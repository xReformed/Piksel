import type {
  ColorizerJob,
  ColorizerRequest,
  ColorizerResponse,
} from '../worker/colorizerProtocol.ts'
import { detectDevice, type DeviceInfo } from './device.ts'
import { modelFileUrl } from './models.ts'

// DDColor Artistic (Apache-2.0), converted by scripts/convert_ddcolor.py. Only fp32: in fp16 the
// encoder's layer norms overflow on GPUs that really compute in fp16, which washes out the colors.
export const colorizerModel = {
  label: 'DDColor Artistic',
  file: 'ddcolor-artistic.fp32.onnx',
  downloadMB: 912,
}

export type ColorizerStage =
  { name: 'downloading'; loaded: number; total: number } | { name: 'processing' }

type ColorizeOptions = {
  signal: AbortSignal
  onStage: (stage: ColorizerStage) => void
  // Where the model runs: called before each attempt, so a fallback to the CPU is reported too.
  onBackend: (backend: ColorizerJob['backend']) => void
}

let device: Promise<DeviceInfo> | null = null

export function getDevice(): Promise<DeviceInfo> {
  device ??= detectDevice()
  return device
}

const cpuJob = (): ColorizerJob => ({
  modelUrl: modelFileUrl(colorizerModel.file),
  backend: 'cpu',
})

function planJob(info: DeviceInfo): ColorizerJob {
  return info.webgpu ? { modelUrl: modelFileUrl(colorizerModel.file), backend: 'gpu' } : cpuJob()
}

class GpuFailedError extends Error {}

// One worker, kept between jobs so the model stays loaded.
let worker: Worker | null = null
let nextJobId = 1

function getWorker(): Worker {
  worker ??= new Worker(new URL('../worker/colorizer.worker.ts', import.meta.url), {
    type: 'module',
  })
  return worker
}

// Predicts the colors of `image` and returns them as a 512×512 image for `paint`. If the GPU
// can't run the model (most likely out of memory), it runs again on the CPU. Rejects with an
// AbortError when `signal` aborts.
export async function predictColors(
  image: ImageBitmap,
  { signal, onStage, onBackend }: ColorizeOptions,
): Promise<ImageBitmap> {
  const job = planJob(await getDevice())
  onBackend(job.backend)
  try {
    return await runJob(image, job, signal, onStage)
  } catch (error) {
    if (!(error instanceof GpuFailedError)) throw error
    const fallback = cpuJob()
    onBackend(fallback.backend)
    return runJob(image, fallback, signal, onStage)
  }
}

async function runJob(
  image: ImageBitmap,
  job: ColorizerJob,
  signal: AbortSignal,
  onStage: (stage: ColorizerStage) => void,
): Promise<ImageBitmap> {
  signal.throwIfAborted()
  const instance = getWorker()
  const id = nextJobId++
  // The worker gets its own copy of the pixels; the page keeps the original for its previews.
  const copy = await createImageBitmap(image)

  return new Promise((resolve, reject) => {
    function finish() {
      instance.removeEventListener('message', onMessage)
      instance.removeEventListener('error', onError)
      signal.removeEventListener('abort', onAbort)
    }

    function onAbort() {
      instance.postMessage({ type: 'cancel', id } satisfies ColorizerRequest)
      finish()
      reject(signal.reason)
    }

    function onError(event: ErrorEvent) {
      finish()
      // The worker itself failed (for example, it couldn't start), so start a fresh one next time.
      instance.terminate()
      if (worker === instance) worker = null
      reject(new Error(event.message || 'The colorizer stopped unexpectedly.'))
    }

    function onMessage({ data: message }: MessageEvent<ColorizerResponse>) {
      if (message.id !== id) return
      switch (message.type) {
        case 'stage':
          onStage(message.stage)
          break
        case 'done':
          finish()
          resolve(message.colors)
          break
        case 'error':
          finish()
          reject(
            message.gpuFailed ? new GpuFailedError(message.message) : new Error(message.message),
          )
          break
        case 'cancelled':
          finish()
          reject(new DOMException('Colorizing was cancelled.', 'AbortError'))
          break
      }
    }

    instance.addEventListener('message', onMessage)
    instance.addEventListener('error', onError)
    signal.addEventListener('abort', onAbort, { once: true })
    instance.postMessage({ type: 'colorize', id, job, image: copy } satisfies ColorizerRequest, [
      copy,
    ])
  })
}

// --- Putting the colors on the photo -----------------------------------------------------------
//
// The photo's own brightness (Lab lightness) is kept exactly; only the colors come from the model.
// The conversions match OpenCV's sRGB ↔ Lab, which DDColor was trained with.

const encodeSteps = 4096

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

const toSrgb = Uint8ClampedArray.from({ length: encodeSteps + 1 }, (_, i) => {
  const c = i / encodeSteps
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
})

const labInverse = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787)

function encode(linear: number): number {
  const step = Math.round(linear * encodeSteps)
  return toSrgb[step < 0 ? 0 : step > encodeSteps ? encodeSteps : step]
}

// The photo with the predicted colors, at full size or shrunk to fit `maxSide` (for previews).
// `strength` scales the colors: 0 gives the photo in gray, 1 the model's colors, more is bolder.
export function paint(
  original: ImageBitmap,
  colors: ImageBitmap,
  strength: number,
  maxSide = Infinity,
): OffscreenCanvas {
  const scale = Math.min(1, maxSide / Math.max(original.width, original.height))
  const width = Math.max(1, Math.round(original.width * scale))
  const height = Math.max(1, Math.round(original.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const colorCanvas = new OffscreenCanvas(width, height)
  const colorContext = colorCanvas.getContext('2d', { willReadFrequently: true })
  if (!context || !colorContext) throw new Error("Your browser couldn't create a canvas.")

  context.imageSmoothingQuality = 'high'
  context.drawImage(original, 0, 0, width, height)
  const photo = context.getImageData(0, 0, width, height)
  colorContext.imageSmoothingQuality = 'high'
  colorContext.drawImage(colors, 0, 0, width, height)
  const ab = colorContext.getImageData(0, 0, width, height).data

  const rgba = photo.data
  const aScale = strength / 500
  const bScale = strength / 200
  for (let i = 0; i < rgba.length; i += 4) {
    const y =
      0.212671 * toLinear[rgba[i]] +
      0.71516 * toLinear[rgba[i + 1]] +
      0.072169 * toLinear[rgba[i + 2]]
    const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116
    const x = 0.950456 * labInverse(fy + (ab[i] - 128) * aScale)
    const z = 1.088754 * labInverse(fy - (ab[i + 1] - 128) * bScale)
    rgba[i] = encode(3.240479 * x - 1.53715 * y - 0.498535 * z)
    rgba[i + 1] = encode(-0.969256 * x + 1.875991 * y + 0.041556 * z)
    rgba[i + 2] = encode(0.055648 * x - 0.204043 * y + 1.057311 * z)
  }
  context.putImageData(photo, 0, 0)
  return canvas
}
