import { useEffect, useEffectEvent, useRef, useState } from 'react'
import cat from './assets/samples/cat-bw.webp'
import catThumb from './assets/samples/cat-bw-thumb.webp'
import city from './assets/samples/city-bw.webp'
import cityThumb from './assets/samples/city-bw-thumb.webp'
import lake from './assets/samples/lake-bw.webp'
import lakeThumb from './assets/samples/lake-bw-thumb.webp'
import { primaryButton, secondaryButton } from './components/buttonStyles.ts'
import { ColorizerStage, type ColorizerJob } from './components/colorizer/ColorizerStage.tsx'
import { DeviceStatus } from './components/DeviceStatus.tsx'
import { EmptyState, SampleImages, type Sample } from './components/EmptyState.tsx'
import { DownloadIcon, MaximizeIcon } from './components/icons.tsx'
import { MascotTips } from './components/MascotTips.tsx'
import { Ouroboro } from './components/Ouroboro.tsx'
import { SiteFooter } from './components/SiteFooter.tsx'
import { SiteHeader } from './components/SiteHeader.tsx'
import { Field, Range } from './components/upscaler/controls.tsx'
import { Notice } from './components/upscaler/Notice.tsx'
import { colorizerTips } from './content/colorizerTips.ts'
import { colorizerModel, getDevice, paint, predictColors } from './lib/colorizer.ts'
import type { DeviceInfo } from './lib/device.ts'
import { handOffImage, handoffParam } from './lib/handoff.ts'
import { acceptAttribute, loadImage, releaseImage, type LoadedImage } from './lib/image.ts'

const samples: Sample[] = [
  { name: 'lake', src: lake, thumb: lakeThumb, alt: 'Black-and-white mountain lake with boats' },
  { name: 'city', src: city, thumb: cityThumb, alt: 'Black-and-white city skyline' },
  { name: 'cat', src: cat, thumb: catThumb, alt: 'Black-and-white photo of a cat' },
]

// The "After" side of the slider is drawn at most this size; downloads are full size.
const previewSide = 1600

// PNGs stay PNG (they may be see-through); everything else is saved as a JPEG.
function outputType(image: LoadedImage): { type: string; extension: string; label: string } {
  return image.file.type === 'image/png'
    ? { type: 'image/png', extension: 'png', label: 'PNG' }
    : { type: 'image/jpeg', extension: 'jpg', label: 'JPEG' }
}

export function ColorizerApp() {
  const [device, setDevice] = useState<DeviceInfo | null>(null)
  // Where the latest run went, which differs from the plan when the GPU fails and the CPU takes over.
  const [backend, setBackend] = useState<'gpu' | 'cpu' | null>(null)
  const [image, setImage] = useState<LoadedImage | null>(null)
  const [job, setJob] = useState<ColorizerJob>({ status: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  // How strong the colors are, in percent of what the model predicted.
  const [strength, setStrength] = useState(100)
  const [exporting, setExporting] = useState<'download' | 'upscale' | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  async function run(target: LoadedImage) {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    setJob({ status: 'running', stage: { name: 'processing' } })
    try {
      const colors = await predictColors(target.bitmap, {
        signal: controller.signal,
        onStage: (stage) => {
          if (abortRef.current === controller) setJob({ status: 'running', stage })
        },
        onBackend: (next) => {
          if (abortRef.current === controller) setBackend(next)
        },
      })
      if (abortRef.current === controller) setJob({ status: 'done', colors })
    } catch (caught) {
      // A newer run replaced this one; leave its state alone.
      if (abortRef.current !== controller) return
      setJob({ status: 'idle' })
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : 'Something went wrong.')
      }
    }
  }

  function cancel() {
    abortRef.current?.abort()
    setJob({ status: 'idle' })
  }

  // Processing starts as soon as an image arrives.
  async function openFile(file: File) {
    setError(null)
    try {
      const loaded = await loadImage(file)
      if (image) releaseImage(image)
      setImage(loaded)
      void run(loaded)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That image couldn't be opened.")
    }
  }

  function removeImage() {
    abortRef.current?.abort()
    abortRef.current = null
    if (image) releaseImage(image)
    setImage(null)
    setJob({ status: 'idle' })
    setError(null)
  }

  useEffect(() => {
    void getDevice().then(setDevice)
  }, [])

  // Redraw the slider's "After" image whenever the colors or their strength change.
  useEffect(() => {
    if (!image || job.status !== 'done') return
    let cancelled = false
    paint(image.bitmap, job.colors, strength / 100, previewSide)
      .convertToBlob({ type: 'image/png' })
      .then((blob) => {
        if (cancelled) return
        const url = URL.createObjectURL(blob)
        setPreviewUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous)
          return url
        })
      })
    return () => {
      cancelled = true
    }
  }, [image, job, strength])

  const output = image ? outputType(image) : null
  const resultName =
    image && output
      ? `${image.file.name.replace(/\.[^.]+$/, '') || 'photo'}-colorized.${output.extension}`
      : ''

  async function exportResult(): Promise<Blob | null> {
    if (!image || !output || job.status !== 'done') return null
    return paint(image.bitmap, job.colors, strength / 100).convertToBlob({
      type: output.type,
      quality: 0.95,
    })
  }

  async function download() {
    setExporting('download')
    try {
      const blob = await exportResult()
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = resultName
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } finally {
      setExporting(null)
    }
  }

  // Sends the colored photo straight into the upscaler.
  async function upscaleResult() {
    setExporting('upscale')
    try {
      const blob = await exportResult()
      if (!blob) return
      await handOffImage(blob, resultName)
      window.location.assign(`/upscaler?${handoffParam}`)
    } catch {
      setError("The photo couldn't be passed to the upscaler. Download it and open it there.")
      setExporting(null)
    }
  }

  // Pasting an image anywhere on the page opens it.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const file = Array.from(event.clipboardData?.files ?? []).find((item) =>
      item.type.startsWith('image/'),
    )
    if (!file) return
    event.preventDefault()
    void openFile(file)
  })

  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event)
    window.addEventListener('paste', listener)
    return () => window.removeEventListener('paste', listener)
  }, [])

  const done = job.status === 'done'

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900 antialiased">
      <SiteHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 lg:px-8">
        <section aria-labelledby="colorizer-heading">
          <div className="pt-4 pb-6 sm:pt-8">
            <h1
              id="colorizer-heading"
              className="text-3xl font-bold tracking-[-0.03em] text-slate-950 sm:text-4xl"
            >
              Photo colorizer
            </h1>
            <p className="mt-2 text-pretty text-slate-500">
              Bring black-and-white photos to life with AI, right in your browser. Your photo is
              never uploaded.
            </p>
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[auto_1fr]">
            <div className="min-w-0 space-y-4">
              {!image && <SampleImages onFile={openFile} samples={samples} />}

              {error && <Notice tone="error">{error}</Notice>}
              {image ? (
                <ColorizerStage
                  image={image}
                  job={job}
                  previewUrl={previewUrl}
                  onCancel={cancel}
                  onRetry={() => void run(image)}
                  onReplace={() => replaceInputRef.current?.click()}
                  onRemove={removeImage}
                />
              ) : (
                <EmptyState onFile={openFile} />
              )}
              <input
                ref={replaceInputRef}
                type="file"
                accept={acceptAttribute}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void openFile(file)
                  event.target.value = ''
                }}
              />
            </div>

            <aside
              aria-labelledby="colorizer-settings-heading"
              className="flex flex-col rounded-2xl bg-white shadow-xs ring-1 ring-slate-900/10 lg:row-span-2"
            >
              <div className="space-y-6 p-5 sm:p-6">
                <h2
                  id="colorizer-settings-heading"
                  className="text-lg font-semibold text-slate-950"
                >
                  Settings
                </h2>

                <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-900/5">
                  <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Result
                  </p>
                  {image && output ? (
                    <p className="mt-1 font-semibold text-slate-950 tabular-nums">
                      {image.width} × {image.height} {output.label}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">
                      Add a photo to get it back in color, at full size.
                    </p>
                  )}
                  <p className="mt-1 text-xs text-slate-500">
                    {colorizerModel.label}
                    {` · ${colorizerModel.downloadMB} MB, downloaded once`}
                  </p>
                </div>

                <Field
                  label="Color strength"
                  htmlFor="color-strength"
                  aside={`${strength}%`}
                  hint="100% is what the AI picked. Lower is more muted, higher is bolder."
                >
                  <Range
                    id="color-strength"
                    value={strength}
                    min={0}
                    max={150}
                    step={5}
                    onChange={setStrength}
                  />
                </Field>
              </div>

              <div className="space-y-3 border-t border-slate-200 p-5 sm:p-6">
                <button
                  type="button"
                  onClick={() => void download()}
                  disabled={!done || exporting !== null}
                  className={`${primaryButton} h-12 w-full`}
                >
                  {exporting === 'download' ? (
                    <Ouroboro className="size-4" />
                  ) : (
                    <DownloadIcon className="size-4" />
                  )}
                  {exporting === 'download'
                    ? 'Preparing…'
                    : `Download ${output ? output.label : 'photo'}`}
                </button>
                <button
                  type="button"
                  onClick={() => void upscaleResult()}
                  disabled={!done || exporting !== null}
                  className={`${secondaryButton} h-11 w-full`}
                >
                  {exporting === 'upscale' ? (
                    <Ouroboro className="size-4" />
                  ) : (
                    <MaximizeIcon className="size-4" />
                  )}
                  {exporting === 'upscale' ? 'Opening the upscaler…' : 'Upscale this'}
                </button>
                <DeviceStatus
                  device={device}
                  backend={backend ?? (device?.webgpu ? 'gpu' : 'cpu')}
                  working={job.status === 'running'}
                  cpuReason="Your GPU couldn't run the model, so the CPU took over · on your device"
                />
              </div>
            </aside>

            {/* Mira, under the image on the left, as on the other tools. */}
            <div className="lg:col-start-1">
              <MascotTips tips={colorizerTips} context={{ image, job, backend }} />
            </div>
          </div>
        </section>
      </main>

      <SiteFooter tight />
    </div>
  )
}
