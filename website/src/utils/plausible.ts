import type { Uppy } from '@uppy/core'

import transloaditUrl from './transloadit-url.cjs'

type Props = Record<string, string | number | boolean>

declare global {
  interface Window {
    plausible?: ((eventName: string, options?: { props: Props }) => void) & {
      q?: unknown[][]
    }
  }
}

export function trackPlausibleEvent(eventName: string, props?: Props): void {
  if (typeof window === 'undefined') return

  try {
    if (!window.plausible) {
      const q: unknown[][] = []
      window.plausible = Object.assign(
        (...args: unknown[]) => {
          q.push(args)
        },
        { q },
      )
    }
    window.plausible(eventName, props ? { props } : undefined)
  } catch {
    // Analytics failures must not interrupt uploads or clipboard actions.
  }
}

export function transloaditClickProps(href: string) {
  const url = transloaditUrl.parse(href)
  if (!url) return null

  return {
    campaign: url.searchParams.get('utm_campaign') || 'untagged',
    placement: url.searchParams.get('utm_content') || 'unknown',
    destination: url.pathname || '/',
  }
}

const trackedDemos = new WeakSet()

export function trackDemoInstance(
  uppy: Pick<Uppy, 'on' | 'off'>,
  page: 'home' | 'examples' | 'guide-custom-ui',
): () => void {
  if (trackedDemos.has(uppy)) return () => {}
  trackedDemos.add(uppy)

  let started = false
  const onFileAdded = () => {
    if (started) return
    started = true
    trackPlausibleEvent('Demo Start', { page })
  }
  const onUpload = (_uploadID: string, files: unknown[]) => {
    if (!Array.isArray(files) || files.length === 0) return
    trackPlausibleEvent('Demo Upload', { page })
  }

  uppy.on('file-added', onFileAdded)
  uppy.on('upload', onUpload)

  return () => {
    uppy.off('file-added', onFileAdded)
    uppy.off('upload', onUpload)
    trackedDemos.delete(uppy)
  }
}
