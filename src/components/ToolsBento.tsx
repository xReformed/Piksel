import { useState, type ReactNode } from 'react'
import colorizerAfter from '../assets/colorizer-demo-after.webp'
import colorizerBefore from '../assets/colorizer-demo-before.webp'
import eraserAfter from '../assets/eraser-demo-after.webp'
import eraserBefore from '../assets/eraser-demo-before.webp'
import removerAfter from '../assets/remover-demo-after.webp'
import removerBefore from '../assets/remover-demo-before.webp'
import upscalerAfter1280 from '../assets/upscaler-demo-after-1280.webp'
import upscalerAfter960 from '../assets/upscaler-demo-after-960.webp'
import upscalerBefore from '../assets/upscaler-demo-before.webp'
import { toolsById, type Tool } from '../content/tools.ts'
import { CompareSlider } from './CompareSlider.tsx'
import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChipIcon,
  DownloadIcon,
  UploadIcon,
} from './icons.tsx'
import { SectionHeading } from './SectionHeading.tsx'

const cardClass = 'overflow-hidden rounded-3xl bg-slate-100 ring-1 ring-slate-900/5'
const linkClass =
  'group inline-flex items-center gap-2 rounded-lg bg-ink px-5 py-3 font-semibold text-brand-300 shadow-sm transition-colors hover:bg-ink/85'
const arrowClass =
  'grid size-11 place-items-center rounded-full bg-white text-ink shadow-sm ring-1 ring-slate-900/10 transition-colors hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600'

const checkerboard = {
  backgroundImage: 'repeating-conic-gradient(#e2e8f0 0% 25%, #f8fafc 0% 50%)',
  backgroundSize: '16px 16px',
}

// One tool in the carousel, with a real before and after made by its AI model.
type Slide = {
  tool: Tool
  action: string
  // Added to the tool's description.
  hint: string
  file: string
  badge: string
  // Shown after the badge on wider screens.
  model: string
  before: string
  after: string
  afterSrcSet?: string
  alt: string
  result?: string
  // The result has a see-through background, shown as a checkerboard.
  transparent?: boolean
}

const slides: Slide[] = [
  {
    // A 320 px original and its real 4× result from Real-ESRGAN x4plus anime 6B.
    tool: toolsById['upscaler'],
    action: 'Open the upscaler',
    hint: 'Drag the slider to compare a small original with the AI result.',
    file: 'Mira.png',
    badge: '4×',
    model: 'Real-ESRGAN anime',
    before: upscalerBefore,
    after: upscalerAfter1280,
    afterSrcSet: `${upscalerAfter960} 960w, ${upscalerAfter1280} 1280w`,
    alt: 'Anime illustration of a purple-haired artist resting her chin on her hand at a drawing tablet',
  },
  {
    // The cat sample, cut out by BiRefNet.
    tool: toolsById['background-remover'],
    action: 'Remove a background',
    hint: 'Drag the slider to compare the photo with its cut-out.',
    file: 'cat.jpg',
    badge: 'Cut-out',
    model: 'BiRefNet',
    before: removerBefore,
    after: removerAfter,
    alt: 'A black and white cat leaning on a wooden ledge',
    result: 'with its background removed',
    transparent: true,
  },
  {
    // The lake sample with its boats brushed over and erased by LaMa.
    tool: toolsById['inpainting'],
    action: 'Erase objects',
    hint: 'Drag the slider to watch the boats disappear from the lake.',
    file: 'lake.jpg',
    badge: 'Erased',
    model: 'LaMa',
    before: eraserBefore,
    after: eraserAfter,
    alt: 'A mountain lake with rowing boats by a wooden pier',
    result: 'with the boats erased',
  },
  {
    // A black-and-white city skyline, colored by DDColor Artistic.
    tool: toolsById['colorizer'],
    action: 'Colorize a photo',
    hint: 'Drag the slider to see the city in color.',
    file: 'skyline.jpg',
    badge: 'Colorized',
    model: 'DDColor',
    before: colorizerBefore,
    after: colorizerAfter,
    alt: 'A black-and-white aerial view of a city skyline by a lake',
    result: 'in color',
  },
].filter((slide) => slide.tool.available)

// A card's link to its tool page.
function ToolLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={linkClass}>
      {children}
      <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
    </a>
  )
}

// The tools one at a time, each with a before-and-after slider. The arrows step through them.
function ToolCarousel() {
  const [index, setIndex] = useState(0)
  const slide = slides[index]
  const step = (by: number) => setIndex((current) => (current + by + slides.length) % slides.length)

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Tools"
      className={`${cardClass} grid items-center gap-10 p-6 sm:p-10 lg:col-span-2 lg:grid-cols-[2fr_3fr]`}
    >
      <div>
        <div key={slide.tool.id} aria-live="polite" className="animate-tip-in">
          <h3 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {slide.tool.name}
          </h3>
          <p className="mt-4 max-w-md text-pretty text-slate-600">
            {slide.tool.description} {slide.hint}
          </p>
          <div className="mt-8">
            <ToolLink href={slide.tool.href}>{slide.action}</ToolLink>
          </div>
        </div>

        <div className="mt-10 flex items-center gap-4">
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label="Previous tool"
            className={arrowClass}
          >
            <ChevronLeftIcon className="size-5" />
          </button>
          <div className="flex items-center">
            {slides.map((item, itemIndex) => (
              <button
                key={item.tool.id}
                type="button"
                onClick={() => setIndex(itemIndex)}
                aria-label={item.tool.name}
                aria-current={itemIndex === index}
                className="group p-1.5"
              >
                <span
                  className={`block h-2 rounded-full transition-all ${itemIndex === index ? 'w-6 bg-ink' : 'w-2 bg-slate-300 group-hover:bg-slate-400'}`}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label="Next tool"
            className={arrowClass}
          >
            <ChevronRightIcon className="size-5" />
          </button>
        </div>
      </div>

      <div
        key={slide.tool.id}
        aria-roledescription="slide"
        aria-label={`${index + 1} of ${slides.length}`}
        className="animate-tip-in rounded-2xl bg-white shadow-sm ring-1 ring-slate-900/5"
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <p className="flex items-center gap-1.5 font-semibold text-ink">
            {slide.file}
            <ChevronDownIcon className="size-4 text-slate-400" />
          </p>
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-brand-700">
            {slide.badge}
            <span className="hidden sm:inline"> · {slide.model}</span>
          </span>
        </div>
        <div className="p-3">
          <div
            className="overflow-hidden rounded-xl bg-slate-100"
            style={slide.transparent ? checkerboard : undefined}
          >
            <CompareSlider
              beforeSrc={slide.before}
              afterSrc={slide.after}
              afterSrcSet={slide.afterSrcSet}
              sizes="(min-width: 80rem) 44rem, 100vw"
              alt={slide.alt}
              result={slide.result}
              className="aspect-square"
            />
          </div>
        </div>
      </div>
    </div>
  )
}

const privacyRows = [
  { Icon: UploadIcon, label: 'Uploaded to a server', value: 'Never', good: true },
  { Icon: ChipIcon, label: 'Processed on', value: 'Your GPU' },
  { Icon: DownloadIcon, label: 'AI model', value: 'Downloaded once' },
]

function PrivacyMock() {
  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4">
        <p className="font-semibold text-ink">Where your image goes</p>
        <span className="text-xs font-medium text-slate-500">This device only</span>
      </div>
      <ul className="divide-y divide-slate-100 px-5 pb-6">
        {privacyRows.map(({ Icon, label, value, good }) => (
          <li key={label} className="flex items-center justify-between gap-4 py-3.5 text-sm">
            <span className="flex items-center gap-3 text-slate-600">
              <span className="grid size-8 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <Icon className="size-4" />
              </span>
              {label}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${good ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-700'}`}
            >
              {value}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

// The home page's tools: a carousel of every tool, then the privacy card.
export function ToolsBento() {
  return (
    <section id="tools" aria-labelledby="tools-heading" className="mt-24 scroll-mt-8 sm:mt-32">
      <SectionHeading
        id="tools-heading"
        title="Powerful AI tools, right in your browser"
        description="Studio-quality results without uploads, accounts or watermarks, on the hardware you already have."
      />

      <div className="mt-14 grid gap-5 lg:grid-cols-2">
        <ToolCarousel />

        <div
          className={`${cardClass} grid items-center gap-10 p-6 sm:p-10 lg:col-span-2 lg:grid-cols-[3fr_2fr]`}
        >
          <div>
            <h3 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Private by design
            </h3>
            <p className="mt-4 max-w-md text-pretty text-slate-600">
              Every tool runs in your browser on your own hardware. Your images are never uploaded,
              stored or seen by anyone else.
            </p>
          </div>
          <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-900/5 lg:order-first">
            <PrivacyMock />
          </div>
        </div>
      </div>
    </section>
  )
}
