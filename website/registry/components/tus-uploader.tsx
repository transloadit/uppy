'use client'

import type { Meta, Restrictions, UploadResult, UppyEventMap } from '@uppy/core'
import type { TusBody, TusOptions } from '@uppy/tus'
import type { ReactNode } from 'react'

import Uppy from '@uppy/core'
import Tus from '@uppy/tus'
import { useEffect, useId, useRef, useState } from 'react'

import { UppyDropzone } from '@/components/uppy-dropzone'
import { cn } from '@/lib/utils'

export interface TusUploaderProps {
  /**
   * Tus server endpoint URL (for example `https://tusd.tusdemo.net/files/`).
   * Changing `endpoint` starts a fresh Uppy session, which drops the added
   * files and any upload in progress, so credentials are never sent to a
   * previous endpoint's persisted upload URL. For provider-specific
   * setups (such as Supabase Storage's 6 MiB chunks and bucket metadata),
   * customize this component after installing it.
   */
  endpoint: string
  /**
   * Stable Uppy instance ID. Pass a fixed string (e.g. `'documents-uploader'`)
   * if you want uploads to resume across page reloads, since Tus fingerprints
   * include the Uppy instance ID.
   */
  id?: string | undefined
  /**
   * Static headers or per-file header factory sent with tus requests.
   * For rotating short-lived tokens (such as `Authorization`), set the header
   * exclusively in `onBeforeRequest` instead of duplicating it in `headers`
   * (XHR combines repeated headers).
   */
  headers?: TusOptions<Meta, TusBody>['headers'] | undefined
  /** Hook called before every tus HTTP request (ideal for refreshing auth tokens). */
  onBeforeRequest?: TusOptions<Meta, TusBody>['onBeforeRequest'] | undefined
  /**
   * Maximum chunk size in bytes. Defaults to `@uppy/tus`'s default
   * (`Infinity`). Like `endpoint`, changing it starts a fresh Uppy session,
   * dropping the added files and any upload in progress.
   */
  chunkSize?: number | undefined
  /**
   * Retry backoff delays in milliseconds, also used when the server rate
   * limits. Defaults to `@uppy/tus`'s default. Changing it starts a fresh
   * Uppy session, dropping the added files and any upload in progress.
   */
  retryDelays?: number[] | undefined
  /**
   * Send cookies and credentials on cross-origin tus requests. Defaults to
   * `false`. Changing it starts a fresh Uppy session, dropping the added
   * files and any upload in progress.
   */
  withCredentials?: boolean | undefined
  /** Client-side UX restrictions (always enforce limits on the server too). */
  restrictions?: Partial<Restrictions> | undefined
  /** Automatically start uploading as soon as files are added. */
  autoProceed?: boolean | undefined
  /** Primary dropzone prompt. */
  label?: ReactNode | undefined
  /** Helper text displayed beneath the dropzone prompt. */
  note?: ReactNode | undefined
  /** Optional wrapper class name. */
  className?: string | undefined
  /**
   * Called when an upload batch finishes with at least one succeeded or failed
   * file (empty cancellation batches are ignored). Check `result.failed` as
   * well as `result.successful`.
   */
  onComplete?: ((result: UploadResult<Meta, TusBody>) => void) | undefined
  /** Called whenever a file fails to upload. */
  onUploadError?: UppyEventMap<Meta, TusBody>['upload-error'] | undefined
}

/**
 * Resumable file uploader powered by `@uppy/tus` with pause/resume and retry.
 */
export function TusUploader({
  endpoint,
  id,
  headers,
  onBeforeRequest,
  chunkSize,
  retryDelays,
  withCredentials,
  restrictions,
  autoProceed = false,
  label,
  note,
  className,
  onComplete,
  onUploadError,
}: TusUploaderProps) {
  const reactId = useId()
  const uppyId = id ?? `uppy-tus-${reactId.replace(/[^\w-]/g, '')}`
  const [uppy, setUppy] = useState<Uppy<Meta, TusBody> | null>(null)

  // Callbacks read the latest props without recreating the Uppy instance.
  const latest = useRef({ headers, onBeforeRequest, onComplete, onUploadError })
  useEffect(() => {
    latest.current = { headers, onBeforeRequest, onComplete, onUploadError }
  })

  const defaultRestrictions = useRef<Restrictions | undefined>(undefined)
  // @uppy/tus reads some options, such as `retryDelays`, only when it is
  // created, so they are passed here. Only the ones that were set, so it
  // keeps its own defaults.
  const retryDelaysKey = JSON.stringify(retryDelays)
  useEffect(() => {
    const instance = new Uppy<Meta, TusBody>({ id: uppyId }).use(
      Tus<Meta, TusBody>,
      {
        endpoint,
        ...(chunkSize !== undefined && { chunkSize }),
        ...(withCredentials !== undefined && { withCredentials }),
        ...(retryDelaysKey !== undefined && {
          retryDelays: JSON.parse(retryDelaysKey),
        }),
        headers: (file) => {
          const { headers } = latest.current
          return typeof headers === 'function' ? headers(file) : (headers ?? {})
        },
        onBeforeRequest: (req, file) =>
          latest.current.onBeforeRequest?.(req, file),
      },
    )
    instance.on('complete', (result) => {
      // Ignore empty batches, such as after "Cancel all".
      if (result.successful?.length || result.failed?.length) {
        latest.current.onComplete?.(result)
      }
    })
    instance.on('upload-error', (...args) => {
      latest.current.onUploadError?.(...args)
    })

    defaultRestrictions.current = instance.opts.restrictions
    setUppy(instance)
    return () => {
      instance.destroy()
      setUppy(null)
    }
  }, [uppyId, endpoint, chunkSize, withCredentials, retryDelaysKey])

  // Restrictions are merged over Uppy's defaults, so a removed key reverts.
  const restrictionsKey = JSON.stringify(restrictions ?? {})
  useEffect(() => {
    uppy?.setOptions({
      autoProceed,
      restrictions: {
        ...defaultRestrictions.current,
        ...JSON.parse(restrictionsKey),
      },
    })
  }, [uppy, autoProceed, restrictionsKey])

  if (!uppy) {
    return (
      <div
        aria-busy="true"
        className={cn(
          'min-h-[168px] w-full rounded-lg border-2 border-dashed border-border bg-muted/20',
          className,
        )}
      />
    )
  }

  return (
    <UppyDropzone
      uppy={uppy}
      label={label}
      note={note}
      className={className}
      showUploadButton={!autoProceed}
    />
  )
}
