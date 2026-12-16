'use client'

import type {
  Body,
  Meta,
  Restrictions,
  UploadResult,
  UppyEventMap,
} from '@uppy/core'
import type { TusBody, TusOptions } from '@uppy/tus'
import type { ReactNode } from 'react'

import Uppy from '@uppy/core'
import Tus from '@uppy/tus'
import { useEffect, useId, useRef, useState } from 'react'

import { UppyDropzone } from '@/components/uppy-dropzone'
import { cn } from '@/lib/utils'

const DEFAULT_RESTRICTIONS: Restrictions = {
  maxFileSize: null,
  minFileSize: null,
  maxTotalFileSize: null,
  maxNumberOfFiles: null,
  minNumberOfFiles: null,
  allowedFileTypes: null,
  requiredMetaFields: [],
}

const DEFAULT_RETRY_DELAYS = [100, 1000, 3000, 5000]

function mergeRestrictions(
  restrictions?: Partial<Restrictions> | undefined,
): Restrictions {
  return {
    maxFileSize:
      restrictions?.maxFileSize !== undefined
        ? restrictions.maxFileSize
        : DEFAULT_RESTRICTIONS.maxFileSize,
    minFileSize:
      restrictions?.minFileSize !== undefined
        ? restrictions.minFileSize
        : DEFAULT_RESTRICTIONS.minFileSize,
    maxTotalFileSize:
      restrictions?.maxTotalFileSize !== undefined
        ? restrictions.maxTotalFileSize
        : DEFAULT_RESTRICTIONS.maxTotalFileSize,
    maxNumberOfFiles:
      restrictions?.maxNumberOfFiles !== undefined
        ? restrictions.maxNumberOfFiles
        : DEFAULT_RESTRICTIONS.maxNumberOfFiles,
    minNumberOfFiles:
      restrictions?.minNumberOfFiles !== undefined
        ? restrictions.minNumberOfFiles
        : DEFAULT_RESTRICTIONS.minNumberOfFiles,
    allowedFileTypes:
      restrictions?.allowedFileTypes !== undefined
        ? restrictions.allowedFileTypes
        : DEFAULT_RESTRICTIONS.allowedFileTypes,
    requiredMetaFields:
      restrictions?.requiredMetaFields ??
      DEFAULT_RESTRICTIONS.requiredMetaFields,
  }
}

export interface TusUploaderProps {
  /**
   * Tus server endpoint URL (for example `https://tusd.tusdemo.net/files/`).
   * Changing `endpoint` starts a fresh Uppy session so credentials are never
   * sent to a previous endpoint's persisted upload URL. For provider-specific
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
  headers?: TusOptions<Meta, Body>['headers'] | undefined
  /** Hook called before every tus HTTP request (ideal for refreshing auth tokens). */
  onBeforeRequest?: TusOptions<Meta, Body>['onBeforeRequest'] | undefined
  /** Maximum chunk size in bytes. Defaults to `@uppy/tus`'s default (`Infinity`). */
  chunkSize?: number | undefined
  /** Retry backoff delays in milliseconds. */
  retryDelays?: number[] | undefined
  /** Send cookies and credentials on cross-origin tus requests. */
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
  withCredentials = false,
  restrictions,
  autoProceed = false,
  label,
  note,
  className,
  onComplete,
  onUploadError,
}: TusUploaderProps) {
  const rawId = useId()
  const instanceId = id ?? `uppy-tus-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const normalizedRestrictions = mergeRestrictions(restrictions)
  const resolvedChunkSize = chunkSize ?? Infinity
  const resolvedRetryDelays = retryDelays ?? DEFAULT_RETRY_DELAYS

  const optionsSignature = JSON.stringify({
    autoProceed,
    restrictions: normalizedRestrictions,
  })
  const transportSignature = JSON.stringify({
    withCredentials,
    chunkSize: Number.isFinite(resolvedChunkSize)
      ? resolvedChunkSize
      : 'Infinity',
    retryDelays: resolvedRetryDelays,
  })

  const headersRef = useRef(headers)
  const onBeforeRequestRef = useRef(onBeforeRequest)
  const onCompleteRef = useRef(onComplete)
  const onUploadErrorRef = useRef(onUploadError)
  const initialConfigRef = useRef({
    autoProceed,
    restrictions: normalizedRestrictions,
    withCredentials,
    chunkSize: resolvedChunkSize,
    retryDelays: resolvedRetryDelays,
    optionsSignature,
    transportSignature,
  })
  const lastOptionsSignatureRef = useRef<string | null>(null)
  const lastTransportSignatureRef = useRef<string | null>(null)

  useEffect(() => {
    headersRef.current = headers
    onBeforeRequestRef.current = onBeforeRequest
    onCompleteRef.current = onComplete
    onUploadErrorRef.current = onUploadError
    initialConfigRef.current = {
      autoProceed,
      restrictions: normalizedRestrictions,
      withCredentials,
      chunkSize: resolvedChunkSize,
      retryDelays: resolvedRetryDelays,
      optionsSignature,
      transportSignature,
    }
  })

  const [uppy, setUppy] = useState<Uppy<Meta, TusBody> | null>(null)

  useEffect(() => {
    const initial = initialConfigRef.current
    lastOptionsSignatureRef.current = initial.optionsSignature
    lastTransportSignatureRef.current = initial.transportSignature

    const instance = new Uppy<Meta, TusBody>({
      id: instanceId,
      autoProceed: initial.autoProceed,
      restrictions: initial.restrictions,
    }).use(Tus, {
      endpoint,
      withCredentials: initial.withCredentials,
      chunkSize: initial.chunkSize,
      retryDelays: initial.retryDelays,
      headers: (file) => {
        const current = headersRef.current
        if (typeof current === 'function') return current(file)
        return current ?? {}
      },
      onBeforeRequest: (req, file) => onBeforeRequestRef.current?.(req, file),
    })

    setUppy(instance)

    return () => {
      instance.destroy()
      setUppy(null)
    }
  }, [instanceId, endpoint])

  useEffect(() => {
    if (!uppy) return
    if (lastTransportSignatureRef.current === transportSignature) return
    lastTransportSignatureRef.current = transportSignature
    const tusPlugin = uppy.getPlugin('Tus')
    tusPlugin?.setOptions({
      withCredentials,
      chunkSize: resolvedChunkSize,
      retryDelays: resolvedRetryDelays,
    })
  }, [
    uppy,
    withCredentials,
    resolvedChunkSize,
    resolvedRetryDelays,
    transportSignature,
  ])

  useEffect(() => {
    if (!uppy) return
    if (lastOptionsSignatureRef.current === optionsSignature) return
    lastOptionsSignatureRef.current = optionsSignature
    uppy.setOptions({
      autoProceed,
      restrictions: normalizedRestrictions,
    })
  }, [uppy, autoProceed, normalizedRestrictions, optionsSignature])

  useEffect(() => {
    if (!uppy) return

    const handleComplete = (result: UploadResult<Meta, TusBody>) => {
      if (!result.successful?.length && !result.failed?.length) return
      onCompleteRef.current?.(result)
    }
    const handleUploadError: UppyEventMap<Meta, TusBody>['upload-error'] = (
      file,
      error,
      response,
    ) => {
      onUploadErrorRef.current?.(file, error, response)
    }

    uppy.on('complete', handleComplete)
    uppy.on('upload-error', handleUploadError)

    return () => {
      uppy.off('complete', handleComplete)
      uppy.off('upload-error', handleUploadError)
    }
  }, [uppy])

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
