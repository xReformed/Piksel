// Runs DDColor with onnxruntime-web (WebGPU, or WASM on the CPU) to predict the colors of a photo,
// and sends them back as a small image. Started by src/lib/colorizer.ts.
//
// DDColor takes a fixed 512×512 RGB image (0–1), turns it gray itself, and returns the two color
// channels of the Lab color space (a and b) at 512×512. The page scales those up and puts them on
// the brightness of the original photo, so the result keeps the photo's full size and detail.
import * as ort from 'onnxruntime-web/webgpu'
import { Cancelled, downloadModel, EngineError } from './engine.ts'
import type { ColorizerJob, ColorizerRequest, ColorizerResponse } from './colorizerProtocol.ts'

const side = 512

ort.env.wasm.numThreads = navigator.hardwareConcurrency || 4

class GpuFailed extends Error {}

const cancelled = new Set<number>()
let queue = Promise.resolve()
let loaded: {
  url: string
  backend: ColorizerJob['backend']
  session: ort.InferenceSession
} | null = null

function post(message: ColorizerResponse, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer })
}

function throwIfCancelled(id: number) {
  if (cancelled.has(id)) throw new Cancelled()
}

self.onmessage = (event: MessageEvent<ColorizerRequest>) => {
  const request = event.data
  if (request.type === 'cancel') {
    cancelled.add(request.id)
    return
  }
  // One job at a time: a session can't run two images at once.
  queue = queue.then(() => runJob(request.id, request.job, request.image))
}

async function runJob(id: number, job: ColorizerJob, image: ImageBitmap) {
  try {
    const colors = await colorize(id, job, image)
    post({ type: 'done', id, colors }, [colors])
  } catch (error) {
    if (error instanceof Cancelled || cancelled.has(id)) post({ type: 'cancelled', id })
    else {
      post({
        type: 'error',
        id,
        message: describeError(error),
        gpuFailed: error instanceof GpuFailed,
      })
    }
  } finally {
    image.close()
    cancelled.delete(id)
  }
}

function describeError(error: unknown): string {
  if (error instanceof EngineError || error instanceof GpuFailed) return error.message
  const detail = error instanceof Error ? error.message : String(error)
  return `Colorizing failed: ${detail}`
}

async function getSession(id: number, job: ColorizerJob) {
  if (loaded?.url === job.modelUrl && loaded.backend === job.backend) return loaded.session
  await releaseSession()

  const model = await downloadModel(job.modelUrl, {
    isCancelled: () => cancelled.has(id),
    onProgress: (bytes, total) =>
      post({ type: 'stage', id, stage: { name: 'downloading', loaded: bytes, total } }),
  })
  throwIfCancelled(id)
  post({ type: 'stage', id, stage: { name: 'processing' } })
  try {
    const session = await ort.InferenceSession.create(model, {
      executionProviders: [job.backend === 'gpu' ? 'webgpu' : 'wasm'],
      graphOptimizationLevel: 'all',
    })
    loaded = { url: job.modelUrl, backend: job.backend, session }
    return session
  } catch (error) {
    if (job.backend !== 'gpu') throw error
    throw new GpuFailed("Your GPU couldn't load the AI model.")
  }
}

async function releaseSession() {
  await loaded?.session.release()
  loaded = null
}

async function colorize(id: number, job: ColorizerJob, image: ImageBitmap): Promise<ImageBitmap> {
  const session = await getSession(id, job)
  throwIfCancelled(id)
  post({ type: 'stage', id, stage: { name: 'processing' } })

  const input = new ort.Tensor('float32', readPixels(image), [1, 3, side, side])
  let colors: ImageData
  try {
    const results = await session.run({ [session.inputNames[0]]: input })
    const output = results[session.outputNames[0]]
    try {
      colors = toColorImage(output.data as Float32Array)
    } finally {
      output.dispose()
    }
  } catch (error) {
    if (job.backend !== 'gpu') throw error
    // Most likely the GPU ran out of memory. Free it, so the page can retry on the CPU.
    await releaseSession()
    throw new GpuFailed("Your GPU couldn't run the AI model.")
  }
  throwIfCancelled(id)

  const canvas = new OffscreenCanvas(side, side)
  const context = canvas.getContext('2d')
  if (!context) throw new EngineError("Your browser couldn't create a canvas for the result.")
  context.putImageData(colors, 0, 0)
  return canvas.transferToImageBitmap()
}

// The image squeezed to the model's square input (as DDColor's own pipeline does), as planar RGB
// from 0 to 1. See-through areas read as white.
function readPixels(image: ImageBitmap): Float32Array {
  const canvas = new OffscreenCanvas(side, side)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new EngineError("Your browser couldn't read the image.")
  context.fillStyle = '#fff'
  context.fillRect(0, 0, side, side)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, side, side)
  const rgba = context.getImageData(0, 0, side, side).data

  const plane = side * side
  const pixels = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) pixels[c * plane + i] = rgba[i * 4 + c] / 255
  }
  return pixels
}

// The model's planar a and b channels as an opaque image: red = a + 128, green = b + 128. Whole
// steps of a and b are finer than the eye can tell apart, and an image scales up smoothly on a
// canvas. The values stay exact because the alpha is opaque.
function toColorImage(ab: Float32Array): ImageData {
  const plane = side * side
  const image = new ImageData(side, side)
  const rgba = image.data
  for (let i = 0; i < plane; i++) {
    rgba[i * 4] = ab[i] + 128
    rgba[i * 4 + 1] = ab[plane + i] + 128
    rgba[i * 4 + 2] = 128
    rgba[i * 4 + 3] = 255
  }
  return image
}
