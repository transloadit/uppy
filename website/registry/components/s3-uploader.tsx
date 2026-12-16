'use client'

import type { AwsBody, AwsS3Options } from '@uppy/aws-s3'
import type {
  Body,
  Meta,
  Restrictions,
  UploadResult,
  UppyEventMap,
} from '@uppy/core'
import type { ReactNode } from 'react'

import AwsS3 from '@uppy/aws-s3'
import Uppy from '@uppy/core'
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

const DEFAULT_MULTIPART_THRESHOLD = 100 * 1024 * 1024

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

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every((entry) => typeof entry === 'string')
}

function parsePresignedResponse(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Signing endpoint returned an invalid JSON payload.')
  }
  const data = payload as Record<string, unknown>
  if (typeof data.error === 'string' && data.error.length > 0) {
    throw new Error(data.error)
  }
  if (typeof data.url !== 'string' || data.url.length === 0) {
    throw new Error('Signing endpoint response is missing a presigned "url".')
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(data.url)
  } catch {
    throw new Error('Signing endpoint returned an invalid presigned URL.')
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Signing endpoint URL must use http: or https:.')
  }

  if (data.key !== undefined && typeof data.key !== 'string') {
    throw new Error('Signing endpoint returned a non-string "key".')
  }
  if (data.headers !== undefined && !isStringRecord(data.headers)) {
    throw new Error('Signing endpoint returned invalid "headers".')
  }
  if (data.fields !== undefined && !isStringRecord(data.fields)) {
    throw new Error('Signing endpoint returned invalid "fields".')
  }

  return {
    url: parsedUrl.toString(),
    ...(data.key !== undefined ? { key: data.key } : {}),
    ...(data.headers !== undefined ? { headers: data.headers } : {}),
    ...(data.fields !== undefined ? { fields: data.fields } : {}),
  }
}

export interface S3UploaderProps {
  /**
   * Optional stable Uppy instance ID. Defaults to a sanitized React `useId()`.
   */
  id?: string | undefined
  /**
   * Server endpoint implementing the Uppy `@uppy/aws-s3` v6 `signRequest`
   * contract: accepts a POST JSON signing payload (`method`, `key`, and
   * optional `contentType`, `uploadId`, `partNumber`) and returns
   * `{ url, key?, headers?, fields? }`.
   *
   * Authenticate requests and validate keys, MIME types, and file sizes on
   * your server. See https://uppy.io/docs/aws-s3/#signrequestrequest and
   * https://uppy.io/docs/guides/cloudflare-r2-s3-multipart/.
   */
  signEndpoint?: string | undefined
  /**
   * Optional headers (or sync/async factory) sent to `signEndpoint` (for
   * example, an Authorization header). Sent to your signing route, not to S3.
   */
  signHeaders?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>)
    | undefined
  /**
   * Control when `@uppy/aws-s3` uses multipart uploads.
   * Defaults to files larger than 100 MiB.
   */
  shouldUseMultipart?:
    | AwsS3Options<Meta, Body>['shouldUseMultipart']
    | undefined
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
  onComplete?: ((result: UploadResult<Meta, AwsBody>) => void) | undefined
  /** Called whenever a file fails to upload. */
  onUploadError?: UppyEventMap<Meta, AwsBody>['upload-error'] | undefined
}

/**
 * Direct browser-to-S3 / Cloudflare R2 uploader powered by `@uppy/aws-s3` v6.
 * Supports single-part and multipart uploads with pause/resume and retry.
 */
export function S3Uploader({
  id,
  signEndpoint = '/api/s3/sign',
  signHeaders,
  shouldUseMultipart,
  restrictions,
  autoProceed = false,
  label,
  note,
  className,
  onComplete,
  onUploadError,
}: S3UploaderProps) {
  const rawId = useId()
  const instanceId = id ?? `uppy-s3-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const normalizedRestrictions = mergeRestrictions(restrictions)
  const optionsSignature = JSON.stringify({
    autoProceed,
    restrictions: normalizedRestrictions,
  })

  const signEndpointRef = useRef(signEndpoint)
  const signHeadersRef = useRef(signHeaders)
  const shouldUseMultipartRef = useRef(shouldUseMultipart)
  const onCompleteRef = useRef(onComplete)
  const onUploadErrorRef = useRef(onUploadError)
  const initialOptionsRef = useRef({
    autoProceed,
    restrictions: normalizedRestrictions,
    signature: optionsSignature,
  })
  const lastOptionsSignatureRef = useRef<string | null>(null)

  useEffect(() => {
    signEndpointRef.current = signEndpoint
    signHeadersRef.current = signHeaders
    shouldUseMultipartRef.current = shouldUseMultipart
    onCompleteRef.current = onComplete
    onUploadErrorRef.current = onUploadError
    initialOptionsRef.current = {
      autoProceed,
      restrictions: normalizedRestrictions,
      signature: optionsSignature,
    }
  })

  const [uppy, setUppy] = useState<Uppy<Meta, AwsBody> | null>(null)

  useEffect(() => {
    const abortController = new AbortController()
    const initial = initialOptionsRef.current
    lastOptionsSignatureRef.current = initial.signature

    const instance = new Uppy<Meta, AwsBody>({
      id: instanceId,
      autoProceed: initial.autoProceed,
      restrictions: initial.restrictions,
    }).use(AwsS3, {
      shouldUseMultipart: (file) => {
        const option = shouldUseMultipartRef.current
        if (typeof option === 'function') return option(file)
        if (typeof option === 'boolean') return option
        return (file.size ?? 0) > DEFAULT_MULTIPART_THRESHOLD
      },
      async signRequest(request) {
        const extraHeaders =
          typeof signHeadersRef.current === 'function'
            ? await signHeadersRef.current()
            : signHeadersRef.current

        const response = await fetch(signEndpointRef.current, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...extraHeaders,
          },
          body: JSON.stringify(request),
          signal: abortController.signal,
        })

        if (!response.ok) {
          const status = response.statusText
            ? `${response.status} ${response.statusText}`
            : String(response.status)
          throw new Error(`Failed to sign S3 request (${status})`)
        }

        let payload: unknown
        try {
          payload = await response.json()
        } catch {
          throw new Error('Signing endpoint did not return valid JSON.')
        }

        return parsePresignedResponse(payload)
      },
    })

    setUppy(instance)

    return () => {
      abortController.abort()
      instance.destroy()
      setUppy(null)
    }
  }, [instanceId])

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

    const handleComplete = (result: UploadResult<Meta, AwsBody>) => {
      if (!result.successful?.length && !result.failed?.length) return
      onCompleteRef.current?.(result)
    }
    const handleUploadError: UppyEventMap<Meta, AwsBody>['upload-error'] = (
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
