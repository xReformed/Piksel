"""Convert DDColor weights to ONNX for Piksel's colorizer.

DDColor (Apache-2.0, github.com/piddnad/DDColor) colors black-and-white photos. It sees only the
photo's lightness (at 512×512) and predicts the two color channels of the CIE Lab color space
(a: green to red, b: blue to yellow). The app scales those up and combines them with the lightness
of the original photo, so the result keeps every detail of the original at full size.

The network is rebuilt here from DDColor's `basicsr/archs/ddcolor_arch.py` and its utils, with the
same layer names, so the checkpoint loads into it directly; DDColor's own code isn't needed. The
differences: the encoder returns its features instead of passing them through forward hooks, only
the parts this model uses are kept, and the spectral norms are folded into plain weights.

The exported model also turns the input into gray the way DDColor's pipeline does (sRGB to Lab
lightness, then back to RGB with no color), so the app can pass any image:
    image  float32 [1, 3, 512, 512]  RGB from 0 to 1, color or not
    ab     float32 [1, 2, 512, 512]  Lab a and b (roughly -128 to 127)

Each export is checked against the PyTorch network before it is written.

There's no fp16 version. On a GPU that really computes in fp16, the encoder's channels-first layer
norms overflow (squaring values of up to 3,300 goes far past fp16's largest number, 65,504) and the colors come out dull
and bluish. onnxruntime's CPU quietly runs most fp16 operations in fp32, so a check there doesn't
catch it.

Requirements (the same virtual environment as convert_birefnet.py):
    pip install torch==2.14.1 --index-url https://download.pytorch.org/whl/cpu
    pip install onnx onnxruntime numpy

Usage (ddcolor_artistic.bin is pytorch_model.bin from huggingface.co/piddnad/ddcolor_artistic):
    python scripts/convert_ddcolor.py ddcolor_artistic.bin [--name ddcolor-artistic] [--out public/models]
    python scripts/convert_ddcolor.py ddcolor_paper_tiny.pth --tiny --name ddcolor-tiny
"""

import argparse
import functools
import math
from pathlib import Path

import numpy as np
import onnxruntime
import torch
import torch.nn.functional as F
from torch import nn
from torch.nn.utils import remove_spectral_norm, spectral_norm

SIZE = 512

# --- ConvNeXt encoder (DDColor's convnext.py) ------------------------------------------------


class LayerNorm(nn.Module):
    """Layer norm over the channels, for either (N, H, W, C) or (N, C, H, W) tensors."""

    def __init__(self, channels, channels_first=False):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(channels))
        self.bias = nn.Parameter(torch.zeros(channels))
        self.channels_first = channels_first

    def forward(self, x):
        if not self.channels_first:
            return F.layer_norm(x, self.weight.shape, self.weight, self.bias, 1e-6)
        mean = x.mean(1, keepdim=True)
        variance = (x - mean).pow(2).mean(1, keepdim=True)
        x = (x - mean) / torch.sqrt(variance + 1e-6)
        return self.weight[:, None, None] * x + self.bias[:, None, None]


class Block(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.dwconv = nn.Conv2d(dim, dim, kernel_size=7, padding=3, groups=dim)
        self.norm = LayerNorm(dim)
        self.pwconv1 = nn.Linear(dim, 4 * dim)
        self.act = nn.GELU()
        self.pwconv2 = nn.Linear(4 * dim, dim)
        self.gamma = nn.Parameter(torch.ones(dim))

    def forward(self, x):
        y = self.dwconv(x).permute(0, 2, 3, 1)
        y = self.gamma * self.pwconv2(self.act(self.pwconv1(self.norm(y))))
        return x + y.permute(0, 3, 1, 2)


class ConvNeXt(nn.Module):
    """Returns the normalized features of all four stages (DDColor hooks norm0 to norm3)."""

    def __init__(self, depths, dims):
        super().__init__()
        self.downsample_layers = nn.ModuleList(
            [nn.Sequential(nn.Conv2d(3, dims[0], 4, stride=4), LayerNorm(dims[0], True))]
            + [
                nn.Sequential(LayerNorm(dims[i], True), nn.Conv2d(dims[i], dims[i + 1], 2, stride=2))
                for i in range(3)
            ]
        )
        self.stages = nn.ModuleList(
            [nn.Sequential(*[Block(dims[i]) for _ in range(depths[i])]) for i in range(4)]
        )
        for i in range(4):
            self.add_module(f"norm{i}", LayerNorm(dims[i], True))
        # The classifier's final norm: in the checkpoint, but its output isn't used.
        self.norm = nn.LayerNorm(dims[-1], eps=1e-6)

    def forward(self, x):
        features = []
        for i in range(4):
            x = self.stages[i](self.downsample_layers[i](x))
            features.append(getattr(self, f"norm{i}")(x))
        return features


class Encoder(nn.Module):
    def __init__(self, tiny):
        super().__init__()
        if tiny:
            self.arch = ConvNeXt(depths=[3, 3, 9, 3], dims=[96, 192, 384, 768])
        else:
            self.arch = ConvNeXt(depths=[3, 3, 27, 3], dims=[192, 384, 768, 1536])

    def forward(self, x):
        return self.arch(x)


# --- U-Net decoder (DDColor's unet.py) -------------------------------------------------------


def conv_layer(ni, nf, ks=3, use_activ=True, extra_bn=False):
    """A spectral-normed convolution, then ReLU and batch norm if asked for."""
    conv = spectral_norm(nn.Conv2d(ni, nf, ks, padding=(ks - 1) // 2, bias=not extra_bn))
    layers = [conv]
    if use_activ:
        layers.append(nn.ReLU(True))
    if extra_bn:
        layers.append(nn.BatchNorm2d(nf))
    return nn.Sequential(*layers)


class PixelShuffleICNR(nn.Module):
    """Upsamples by `scale` with a pixel shuffle, then blurs a little against checkerboarding."""

    def __init__(self, ni, nf, scale=2, extra_bn=False):
        super().__init__()
        self.conv = conv_layer(ni, nf * scale**2, ks=1, use_activ=False, extra_bn=extra_bn)
        self.shuf = nn.PixelShuffle(scale)
        self.pad = nn.ReplicationPad2d((1, 0, 1, 0))
        self.blur = nn.AvgPool2d(2, stride=1)
        self.relu = nn.ReLU(True)

    def forward(self, x):
        return self.blur(self.pad(self.shuf(self.relu(self.conv(x)))))


class UnetBlockWide(nn.Module):
    def __init__(self, up_in_c, x_in_c, n_out):
        super().__init__()
        self.shuf = PixelShuffleICNR(up_in_c, n_out, extra_bn=True)
        self.bn = nn.BatchNorm2d(x_in_c)
        self.conv = conv_layer(n_out + x_in_c, n_out, extra_bn=True)
        self.relu = nn.ReLU()

    def forward(self, up_in, skip):
        return self.conv(self.relu(torch.cat([self.shuf(up_in), self.bn(skip)], dim=1)))


# --- Color decoder (DDColor's ddcolor_arch.py and transformer_utils.py) -----------------------


class SelfAttentionLayer(nn.Module):
    def __init__(self, d_model, nhead):
        super().__init__()
        self.self_attn = nn.MultiheadAttention(d_model, nhead)
        self.norm = nn.LayerNorm(d_model)

    def forward(self, tgt, query_pos):
        q = k = tgt + query_pos
        return self.norm(tgt + self.self_attn(q, k, value=tgt)[0])


class CrossAttentionLayer(nn.Module):
    def __init__(self, d_model, nhead):
        super().__init__()
        self.multihead_attn = nn.MultiheadAttention(d_model, nhead)
        self.norm = nn.LayerNorm(d_model)

    def forward(self, tgt, memory, pos, query_pos):
        attended = self.multihead_attn(query=tgt + query_pos, key=memory + pos, value=memory)[0]
        return self.norm(tgt + attended)


class FFNLayer(nn.Module):
    def __init__(self, d_model, dim_feedforward):
        super().__init__()
        self.linear1 = nn.Linear(d_model, dim_feedforward)
        self.linear2 = nn.Linear(dim_feedforward, d_model)
        self.norm = nn.LayerNorm(d_model)

    def forward(self, tgt):
        return self.norm(tgt + self.linear2(F.relu(self.linear1(tgt))))


class MLP(nn.Module):
    def __init__(self, input_dim, hidden_dim, output_dim, num_layers):
        super().__init__()
        dims = [input_dim] + [hidden_dim] * (num_layers - 1) + [output_dim]
        self.layers = nn.ModuleList(nn.Linear(n, k) for n, k in zip(dims[:-1], dims[1:]))

    def forward(self, x):
        for i, layer in enumerate(self.layers):
            x = layer(x) if i == len(self.layers) - 1 else F.relu(layer(x))
        return x


@functools.cache
def position_embedding(height, width, num_pos_feats=128, temperature=10000):
    """DETR's sine position embedding, normalized, for a fixed feature size: (H*W, 1, 256).
    Cached, so the export (which runs the model once first) stores it as a constant."""
    y_embed = torch.arange(1, height + 1, dtype=torch.float32)[:, None].expand(height, width)
    x_embed = torch.arange(1, width + 1, dtype=torch.float32)[None, :].expand(height, width)
    eps, scale = 1e-6, 2 * math.pi
    y_embed = y_embed / (height + eps) * scale
    x_embed = x_embed / (width + eps) * scale
    dim_t = torch.arange(num_pos_feats, dtype=torch.float32)
    dim_t = temperature ** (2 * (dim_t // 2) / num_pos_feats)
    pos_x = x_embed[:, :, None] / dim_t
    pos_y = y_embed[:, :, None] / dim_t
    pos_x = torch.stack((pos_x[:, :, 0::2].sin(), pos_x[:, :, 1::2].cos()), dim=3).flatten(2)
    pos_y = torch.stack((pos_y[:, :, 0::2].sin(), pos_y[:, :, 1::2].cos()), dim=3).flatten(2)
    return torch.cat((pos_y, pos_x), dim=2).reshape(height * width, 1, 2 * num_pos_feats)


class MultiScaleColorDecoder(nn.Module):
    def __init__(self, in_channels, num_queries, num_scales, dec_layers, hidden_dim=256):
        super().__init__()
        self.num_layers = dec_layers
        self.transformer_self_attention_layers = nn.ModuleList(
            SelfAttentionLayer(hidden_dim, 8) for _ in range(dec_layers)
        )
        self.transformer_cross_attention_layers = nn.ModuleList(
            CrossAttentionLayer(hidden_dim, 8) for _ in range(dec_layers)
        )
        self.transformer_ffn_layers = nn.ModuleList(
            FFNLayer(hidden_dim, 2048) for _ in range(dec_layers)
        )
        self.decoder_norm = nn.LayerNorm(hidden_dim)
        self.query_feat = nn.Embedding(num_queries, hidden_dim)
        self.query_embed = nn.Embedding(num_queries, hidden_dim)
        self.num_feature_levels = num_scales
        self.level_embed = nn.Embedding(num_scales, hidden_dim)
        self.input_proj = nn.ModuleList(nn.Conv2d(c, hidden_dim, 1) for c in in_channels)
        self.color_embed = MLP(hidden_dim, hidden_dim, 256, 3)

    def forward(self, x, img_features):
        src, pos = [], []
        for i in range(self.num_feature_levels):
            _, _, height, width = x[i].shape
            pos.append(position_embedding(height, width))
            projected = self.input_proj[i](x[i]).flatten(2) + self.level_embed.weight[i][None, :, None]
            src.append(projected.permute(2, 0, 1))

        query_embed = self.query_embed.weight.unsqueeze(1)
        output = self.query_feat.weight.unsqueeze(1)
        for i in range(self.num_layers):
            level = i % self.num_feature_levels
            output = self.transformer_cross_attention_layers[i](output, src[level], pos[level], query_embed)
            output = self.transformer_self_attention_layers[i](output, query_embed)
            output = self.transformer_ffn_layers[i](output)

        color_embed = self.color_embed(self.decoder_norm(output).transpose(0, 1))  # (1, Q, 256)
        _, channels, height, width = img_features.shape
        # einsum("bqc,bchw->bqhw") as a matrix multiplication.
        out = torch.matmul(color_embed, img_features.reshape(1, channels, height * width))
        return out.reshape(1, -1, height, width)


class Decoder(nn.Module):
    def __init__(self, encoder_dims, num_queries, num_scales, dec_layers, nf=512):
        super().__init__()
        skips = encoder_dims[-2::-1]  # norm2, norm1, norm0
        in_c = encoder_dims[-1]
        layers = []
        for index, skip_c in enumerate(skips):
            out_c = nf // 2 if index == len(skips) - 1 else nf
            layers.append(UnetBlockWide(in_c, skip_c, out_c))
            in_c = out_c
        self.layers = nn.Sequential(*layers)
        self.last_shuf = PixelShuffleICNR(nf // 2, nf // 2, scale=4)
        self.color_decoder = MultiScaleColorDecoder([nf, nf, nf // 2], num_queries, num_scales, dec_layers)

    def forward(self, features):
        out0 = self.layers[0](features[3], features[2])
        out1 = self.layers[1](out0, features[1])
        out2 = self.layers[2](out1, features[0])
        out3 = self.last_shuf(out2)
        return self.color_decoder([out0, out1, out2], out3)


class DDColor(nn.Module):
    def __init__(self, tiny=False, num_queries=100, num_scales=3, dec_layers=9):
        super().__init__()
        self.encoder = Encoder(tiny)
        dims = [96, 192, 384, 768] if tiny else [192, 384, 768, 1536]
        self.decoder = Decoder(dims, num_queries, num_scales, dec_layers)
        self.refine_net = nn.Sequential(conv_layer(num_queries + 3, 2, ks=1, use_activ=False))
        self.register_buffer("mean", torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1))

    def forward(self, x):
        x = (x - self.mean) / self.std
        out = self.decoder(self.encoder(x))
        return self.refine_net(torch.cat([out, x], dim=1))


# --- Turning the input gray, as DDColor's pipeline does with OpenCV ---------------------------


def srgb_to_linear(x):
    return torch.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(x):
    return torch.where(x <= 0.0031308, x * 12.92, 1.055 * x.clamp(min=0.0031308) ** (1 / 2.4) - 0.055)


class Colorizer(nn.Module):
    """RGB in, Lab a and b out. The pipeline converts the image to Lab and back to RGB with a and b
    set to 0, which leaves a gray of the same luminance (Y): that's what DDColor was trained on."""

    def __init__(self, model):
        super().__init__()
        self.model = model
        # OpenCV's sRGB to XYZ matrix, Y row.
        self.register_buffer("luminance", torch.tensor([0.212671, 0.715160, 0.072169]).view(1, 3, 1, 1))

    def forward(self, image):
        y = (srgb_to_linear(image.clamp(0, 1)) * self.luminance).sum(1, keepdim=True)
        gray = linear_to_srgb(y).expand(-1, 3, -1, -1)
        return self.model(gray)


# --- Loading and exporting -------------------------------------------------------------------


def load_model(path, tiny):
    state = torch.load(path, map_location="cpu", weights_only=True)
    if isinstance(state, dict) and "params" in state:
        state = state["params"]
    model = DDColor(tiny=tiny)
    model.load_state_dict(state, strict=True)
    model.eval()
    # Fold each spectral norm (weight / its largest singular value) into a plain weight.
    for module in model.modules():
        if isinstance(module, nn.Conv2d) and hasattr(module, "weight_orig"):
            remove_spectral_norm(module)
    return model


def sample_input():
    """A smooth, photo-like input: random noise isn't anything DDColor would color sensibly."""
    torch.manual_seed(1)
    return F.interpolate(torch.rand(1, 3, 12, 12), size=(SIZE, SIZE), mode="bicubic").clamp(0, 1)


def export(model, path):
    sample = sample_input()
    with torch.no_grad():
        expected = model(sample).numpy()
        torch.onnx.export(
            model,
            (sample,),
            str(path),
            input_names=["image"],
            output_names=["ab"],
            opset_version=17,
            dynamo=False,
        )
    session = onnxruntime.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    actual = session.run(None, {"image": sample.numpy()})[0]
    difference = float(np.abs(actual - expected).max())
    if actual.shape != expected.shape or difference > 0.05:
        raise SystemExit(f"{path.name}: output mismatch (shape {actual.shape}, diff {difference})")
    return sample, expected, difference


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("weights", type=Path, help="DDColor checkpoint (.bin or .pth)")
    parser.add_argument("--tiny", action="store_true", help="the checkpoint is DDColor-T (ConvNeXt-T)")
    parser.add_argument("--name", default="ddcolor-artistic", help="output file name, before .fp32.onnx")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "public" / "models")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    model = Colorizer(load_model(args.weights, args.tiny)).eval()
    fp32_path = args.out / f"{args.name}.fp32.onnx"
    _, _, difference = export(model, fp32_path)
    print(f"{fp32_path.name} {fp32_path.stat().st_size / 1e6:.0f} MB (ab vs PyTorch: {difference:.1e})")


if __name__ == "__main__":
    main()
