import { canvasToBlob } from '@uppy/core/utils'

const JPEG_TYPE = 'image/jpeg'

export interface HeicDecoderContext {
  quality: number
  maxWidth: number
  maxHeight: number
  maxPixels: number
  signal: AbortSignal
}

export type HeicDecoder = (
  source: Blob,
  context: HeicDecoderContext,
) => Promise<Blob | ImageBitmap>

export interface ConvertToJpegOptions {
  quality: number
  maxWidth: number
  maxHeight: number
  maxPixels: number
  timeout: number
  decoder?: HeicDecoder | undefined
}

export function fitDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number,
  maxPixels: number,
): { width: number; height: number } {
  let scale = 1
  if (Number.isFinite(maxWidth) && maxWidth > 0 && naturalWidth > maxWidth) {
    scale = Math.min(scale, maxWidth / naturalWidth)
  }
  if (
    Number.isFinite(maxHeight) &&
    maxHeight > 0 &&
    naturalHeight > maxHeight
  ) {
    scale = Math.min(scale, maxHeight / naturalHeight)
  }
  const area = naturalWidth * naturalHeight
  if (Number.isFinite(maxPixels) && maxPixels > 0 && area > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / area))
  }
  return {
    width: Math.max(1, Math.floor(naturalWidth * scale)),
    height: Math.max(1, Math.floor(naturalHeight * scale)),
  }
}

function runWithSignalAndTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException('Aborted', 'AbortError'),
    )
  }

  const controller = new AbortController()
  let settled = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const cleanup = () => {
    if (timer !== undefined) clearTimeout(timer)
    signal.removeEventListener('abort', onParentAbort)
  }

  const onParentAbort = () => {
    const reason = signal.reason ?? new DOMException('Aborted', 'AbortError')
    controller.abort(reason)
  }

  signal.addEventListener('abort', onParentAbort, { once: true })

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(controller.signal.reason)
    }

    controller.signal.addEventListener('abort', onAbort, { once: true })

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        controller.abort(
          new Error(`HEIC conversion timed out after ${timeoutMs}ms`),
        )
      }, timeoutMs)
    }

    let promise: Promise<T>
    try {
      promise = run(controller.signal)
    } catch (error) {
      if (!settled) {
        settled = true
        cleanup()
        reject(error)
      }
      return
    }

    promise.then(
      (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      },
    )
  })
}

async function encodeDrawableToJpeg(
  source: HTMLImageElement | ImageBitmap,
  naturalWidth: number,
  naturalHeight: number,
  opts: Pick<
    ConvertToJpegOptions,
    'quality' | 'maxWidth' | 'maxHeight' | 'maxPixels'
  >,
): Promise<Blob | null> {
  const { width, height } = fitDimensions(
    naturalWidth,
    naturalHeight,
    opts.maxWidth,
    opts.maxHeight,
    opts.maxPixels,
  )
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    // Paint a white backdrop so transparent HEIC cutouts do not turn black in JPEG.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(source, 0, 0, width, height)
    return await canvasToBlob(canvas, JPEG_TYPE, opts.quality)
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function normalizeDecodedResult(
  decoded: Blob | ImageBitmap,
  opts: Pick<
    ConvertToJpegOptions,
    'quality' | 'maxWidth' | 'maxHeight' | 'maxPixels'
  >,
  signal: AbortSignal,
): Promise<Blob | null> {
  if (!(decoded instanceof Blob)) {
    try {
      signal.throwIfAborted()
      return await encodeDrawableToJpeg(
        decoded,
        decoded.width,
        decoded.height,
        opts,
      )
    } finally {
      decoded.close()
    }
  }

  // Always re-encode decoded Blobs through the bounded canvas so output
  // dimensions, JPEG format, white backdrop, and EXIF/GPS stripping behave
  // consistently regardless of what the custom decoder returned.
  const image = new Image()
  const url = URL.createObjectURL(decoded)
  try {
    image.src = url
    await image.decode()
    signal.throwIfAborted()
    return await encodeDrawableToJpeg(
      image,
      image.naturalWidth,
      image.naturalHeight,
      opts,
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default async function convertToJpeg(
  source: Blob,
  signal: AbortSignal,
  opts: ConvertToJpegOptions,
): Promise<Blob> {
  const image = new Image()
  const url = URL.createObjectURL(source)
  try {
    image.src = url
    const decodedNatively = await image.decode().then(
      () => true,
      () => false,
    )
    signal.throwIfAborted()

    let blob: Blob | null
    if (decodedNatively) {
      blob = await encodeDrawableToJpeg(
        image,
        image.naturalWidth,
        image.naturalHeight,
        opts,
      )
    } else {
      if (!opts.decoder) {
        throw new Error(
          'Browser cannot decode HEIC natively. Pass a fallback `decoder` (for example `heicToDecoder` from `@uppy/heic/heic-to`).',
        )
      }
      const fallbackResult = await runWithSignalAndTimeout(
        (decoderSignal) =>
          opts.decoder!(source, {
            quality: opts.quality,
            maxWidth: opts.maxWidth,
            maxHeight: opts.maxHeight,
            maxPixels: opts.maxPixels,
            signal: decoderSignal,
          }),
        signal,
        opts.timeout,
      )
      blob = await normalizeDecodedResult(fallbackResult, opts, signal)
    }

    if (!blob?.size || blob.type !== JPEG_TYPE) {
      throw new Error('JPEG encoding failed')
    }
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
