import { expect, it, vi } from 'vitest'

import convertToJpeg from '../src/convertToJpeg.ts'
import { heicToDecoder } from '../src/heic-to.ts'

const defaultOpts = {
  quality: 0.85,
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 16_000_000,
  timeout: 5_000,
  decoder: heicToDecoder,
}

it('rejects subsequent fallback attempts after the browser blocks the decoder worker', async () => {
  // CSP enforcement can report failure asynchronously after new Worker() succeeds.
  const postMessage = vi.fn(function (this: EventTarget) {
    queueMicrotask(() => this.dispatchEvent(new Event('error')))
  })
  vi.stubGlobal(
    'Worker',
    class extends EventTarget {
      postMessage = postMessage
    },
  )
  try {
    const source = new Blob(['invalid'], { type: 'image/heic' })
    const signal = new AbortController().signal
    await expect(convertToJpeg(source, signal, defaultOpts)).rejects.toThrow(
      'worker failed',
    )
    await expect(convertToJpeg(source, signal, defaultOpts)).rejects.toThrow(
      'worker is unavailable',
    )
    expect(postMessage).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
