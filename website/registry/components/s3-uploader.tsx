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
   * Control when `@uppy/aws-s3` uses multipart uploads. Defaults to the
   * plugin's default (files larger than 100 MiB).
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
  const reactId = useId()
  const uppyId = id ?? `uppy-s3-${reactId.replace(/[^\w-]/g, '')}`
  const [uppy, setUppy] = useState<Uppy<Meta, AwsBody> | null>(null)

  // Callbacks read the latest props without recreating the Uppy instance.
  const latest = useRef({
    signEndpoint,
    signHeaders,
    onComplete,
    onUploadError,
  })
  useEffect(() => {
    latest.current = { signEndpoint, signHeaders, onComplete, onUploadError }
  })

  const defaultRestrictions = useRef<Restrictions | undefined>(undefined)
  useEffect(() => {
    const abortController = new AbortController()
    const instance = new Uppy<Meta, AwsBody>({ id: uppyId }).use(AwsS3, {
      async signRequest(request) {
        const { signEndpoint, signHeaders } = latest.current
        const res = await fetch(signEndpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(typeof signHeaders === 'function'
              ? await signHeaders()
              : signHeaders),
          },
          body: JSON.stringify(request),
          signal: abortController.signal,
        })
        if (!res.ok) {
          throw new Error(`Could not sign upload (${res.status})`)
        }
        return res.json() // { url, key?, headers?, fields? }
      },
    })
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
      abortController.abort()
      instance.destroy()
      setUppy(null)
    }
  }, [uppyId])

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

  useEffect(() => {
    uppy?.getPlugin('AwsS3')?.setOptions({ shouldUseMultipart })
  }, [uppy, shouldUseMultipart])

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
