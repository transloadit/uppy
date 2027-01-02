import type { HeicDecoder } from './convertToJpeg.js'

let workerFailed = false

/**
 * Fallback HEIC decoder powered by the optional `heic-to` peer dependency
 * (`heic-to/csp`). Decodes into an `ImageBitmap` so `@uppy/heic` can scale and
 * encode JPEG once onto a bounded canvas without allocating a full-resolution
 * intermediate canvas inside `heic-to`.
 */
export const heicToDecoder: HeicDecoder = async (source, { signal }) => {
  if (workerFailed) {
    throw new Error('HEIC decoder worker is unavailable')
  }
  const { heicTo } = await import('heic-to/csp')
  signal.throwIfAborted()

  const request = heicTo({ blob: source, type: 'bitmap' })
  // Latch worker failure even if the caller already timed out or aborted.
  const latched = request.catch((error: unknown) => {
    if (error === undefined) {
      workerFailed = true
      throw new Error(
        'HEIC decoder worker failed to start or stopped unexpectedly',
      )
    }
    throw error
  })

  return await latched
}
