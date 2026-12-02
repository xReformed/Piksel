<p align="center">
  <img src="src/assets/mascot/official-piksel-mascot-480.webp" width="220" alt="Mira, Piksel's mascot, holding a drawing pen" />
</p>

<h1 align="center">Piksel</h1>

<p align="center">
  Free AI image tools that run entirely in your browser, on your own GPU.<br />
  No uploads, no sign-up, no watermarks and no limits.
</p>

<p align="center">
  <a href="https://piksel-one.vercel.app"><strong>Open Piksel →</strong></a>
</p>

<!-- Demo video: drag a short screen recording into GitHub's editor here, and keep the link it inserts on its own line. -->

## What you can do

| Tool                                                                  | What it does                                                                              | AI model    |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------- |
| [Image upscaler](https://piksel-one.vercel.app/upscaler)              | Enlarge photos and art up to 4×, recovering sharp edges and fine detail.                  | Real-ESRGAN |
| [Background remover](https://piksel-one.vercel.app/remove-background) | Cut out the subject of a photo, leaving a clean, transparent background.                  | BiRefNet    |
| [Inpainting](https://piksel-one.vercel.app/remove-objects)            | Brush over people, text or clutter, and AI fills in the background behind them.           | LaMa        |
| [Photo colorizer](https://piksel-one.vercel.app/colorize)             | Bring black-and-white photos to life in natural color, keeping every detail at full size. | DDColor     |

Drop in a PNG, JPG or WebP image, compare the before and after, and download the result.

## Why Piksel

- **Private.** Your images never leave your device. They're processed in your browser, on your own hardware, and the only things Piksel downloads are the AI models.
- **Free, with no catch.** There are no accounts, credits, watermarks or daily limits. The work happens on your device, so there are no server costs to pass on to you.
- **Yours to use.** Piksel claims no rights to your results, so you can use them commercially, as long as you have the rights to the original image.
- **Made for your hardware.** Piksel runs on your graphics card and adapts to it, from high-end GPUs down to older cards like the GTX 1050 Ti.

## How it works

The first time you use a tool, your browser downloads its AI model and keeps it, so it doesn't download again on later visits. Piksel runs the model with ONNX Runtime Web, on your graphics card through WebGPU. If WebGPU isn't available, it runs on your CPU instead, which works the same way, just more slowly.

Piksel works best in recent versions of Chrome and Edge, which support WebGPU.

> [!TIP]
> On a laptop with two graphics chips, Windows often gives the browser the slower, built-in one. To use the more powerful GPU, open **Settings → System → Display → Graphics**, set your browser to **High performance**, then restart the browser.

## Built with

- [React](https://react.dev), [Vite](https://vite.dev) and [Tailwind CSS](https://tailwindcss.com)
- [ONNX Runtime Web](https://onnxruntime.ai), with WebGPU and WebAssembly
- Open-source AI models: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause), [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (MIT), [LaMa](https://github.com/advimman/lama) (Apache-2.0) and [DDColor](https://github.com/piddnad/DDColor) (Apache-2.0)

## Running it yourself

```sh
npm install
npm run dev
```

The tools also need their AI model files, which aren't in this repository. [DEVELOPMENT.md](DEVELOPMENT.md) explains how to generate them, how the pages are set up, and what's planned next.
