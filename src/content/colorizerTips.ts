// Mira's tips on the colorizer page. See tips.ts for how they're picked.
import type { ColorizerJob } from '../components/colorizer/ColorizerStage.tsx'
import { colorizerModel } from '../lib/colorizer.ts'
import type { LoadedImage } from '../lib/image.ts'
import type { Tip } from './tips.ts'

export type ColorizerTipContext = {
  image: LoadedImage | null
  job: ColorizerJob
  // Where the latest run went, or null before the first one.
  backend: 'gpu' | 'cpu' | null
}

// Photos smaller than this per side are worth sending to the upscaler.
const smallSide = 1000

export const colorizerTips: Tip<ColorizerTipContext>[] = [
  {
    id: 'download-once',
    text: `The first run downloads the AI model (${colorizerModel.downloadMB} MB), but only once. After that it loads straight from your browser, even offline.`,
    when: ({ job }) => job.status === 'running' && job.stage.name === 'downloading',
  },
  {
    id: 'cpu',
    text: "Your CPU is doing the work this time, so it's slower than a GPU. Your photo still never leaves your device.",
    when: ({ job, backend }) => job.status === 'running' && backend === 'cpu',
  },
  {
    id: 'start',
    text: "Drop in an old black-and-white photo and I'll bring it to life in color. No photo handy? Try one of the samples.",
    when: ({ image }) => !image,
  },
  {
    id: 'strength',
    text: 'Colors too strong, or too faint? Drag Color strength. It changes instantly, without running the AI again.',
    when: ({ job }) => job.status === 'done',
  },
  {
    id: 'small-result',
    text: ({ image }) =>
      image
        ? `Old photos are often small, and this one is ${image.width}×${image.height}. Press 'Upscale this' to make it bigger and sharper.`
        : "Old photos are often small. Press 'Upscale this' to make it bigger and sharper.",
    when: ({ image, job }) =>
      job.status === 'done' && image !== null && Math.min(image.width, image.height) < smallSide,
  },
  {
    id: 'guess',
    text: "I can't know the real colors, only likely ones. Skies turn blue and leaves green, but a coat or a car could have been any color.",
  },
  {
    id: 'detail',
    text: 'Your photo keeps its full size and every detail. I only add color on top of its own brightness.',
  },
  {
    id: 'faded',
    text: 'Faded or sepia photos work too. I ignore the old tint and color them from their brightness alone.',
  },
  {
    id: 'scans',
    text: 'Scanning a print? Crop it to the photo itself, without the white border or album page, for the most natural colors.',
  },
  {
    id: 'paste',
    text: 'You can paste an image with Ctrl+V. No need to save it first.',
  },
]
