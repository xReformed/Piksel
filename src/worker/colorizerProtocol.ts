// Messages between the page (src/lib/colorizer.ts) and the colorizer worker.
import type { ColorizerStage } from '../lib/colorizer.ts'

export type ColorizerJob = {
  modelUrl: string
  backend: 'gpu' | 'cpu'
}

export type ColorizerRequest =
  | { type: 'colorize'; id: number; job: ColorizerJob; image: ImageBitmap }
  | { type: 'cancel'; id: number }

export type ColorizerResponse =
  | { type: 'stage'; id: number; stage: ColorizerStage }
  // `colors` is 512×512: red holds Lab a + 128 and green holds Lab b + 128 (see colorizer.ts).
  | { type: 'done'; id: number; colors: ImageBitmap }
  | { type: 'cancelled'; id: number }
  // `gpuFailed`: the GPU couldn't load or run the model, so the job may work on the CPU.
  | { type: 'error'; id: number; message: string; gpuFailed: boolean }
