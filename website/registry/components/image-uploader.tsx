'use client'

import type {
  Body,
  Meta,
  Restrictions,
  UploadResult,
  UppyEventMap,
} from '@uppy/core'
import type { XHRUploadOptions } from '@uppy/xhr-upload'
import type { ReactNode } from 'react'

import Compressor from '@uppy/compressor'
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'
import { useEffect, useId, useRef, useState } from 'react'

import { UppyDropzone } from '@/components/uppy-dropzone'
import { cn } from '@/lib/utils'

const DEFAULT_ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const DEFAULT_COMPRESSION_LIMIT = 2
const DEFAULT_QUALITY = 0.8
const DEFAULT_MAX_DIMENSION = 4096
const DEFAULT_CONVERT_SIZE = 5_000_000

type Neverify<T> = { [K in keyof T]?: never }

interface ImageUploaderCommonProps {
  /** Primary prompt displayed inside the drop area. */
  label?: ReactNode | undefined
  /** Optional helper text shown below the primary prompt (e.g. file limits). */
  note?: ReactNode | undefined
  /** Optional wrapper class name. */
  className?: string | undefined
  /** Disable adding files through this dropzone. */
  disabled?: boolean | undefined
}

interface ControlledOnlyProps<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
> {
  /**
   * Caller-owned Uppy instance (for example, configured with `@uppy/aws-s3`,
   * `@uppy/tus`, and `@uppy/compressor`). `ImageUploader` does not reconfigure
   * or destroy a caller-provided instance.
   */
  uppy: Uppy<M, B>
  /**
   * Show the Upload button in the footer. Set to `false` when using
   * `autoProceed: true` on your Uppy instance.
   */
  showUploadButton?: boolean | undefined
}

interface EndpointOnlyProps {
  /**
   * HTTP endpoint for `@uppy/xhr-upload` (for example `'/api/upload'`).
   * Expects a JSON response by default; pass `getResponseData` if your server
   * returns an empty `204` or non-JSON body. Changing `endpoint`, `id`,
   * `method`, `fieldName`, `formData`, or `withCredentials` starts a fresh
   * Uppy session, dropping queued files.
   */
  endpoint: string
  /** Optional stable Uppy instance ID. Defaults to a sanitized React `useId()`. */
  id?: string | undefined
  /**
   * HTTP method for `@uppy/xhr-upload`. Defaults to `'POST'`. Note that
   * `formData` defaults to `true` (`multipart/form-data`) even for `'PUT'`;
   * set `formData={false}` for raw binary PUT uploads.
   */
  method?: 'POST' | 'PUT' | 'PATCH' | undefined
  /** Multipart form field name when `formData` is `true`. Defaults to `'file'`. */
  fieldName?: string | undefined
  /** Send files as `multipart/form-data`. Defaults to `true`. */
  formData?: boolean | undefined
  /**
   * Static headers or per-file header factory sent with upload requests.
   * For rotating short-lived tokens (such as `Authorization`), set the header
   * exclusively in `onBeforeRequest` instead of duplicating it in `headers`
   * (XHR combines repeated headers).
   */
  headers?: XHRUploadOptions<Meta, Body>['headers'] | undefined
  /** Send cookies and credentials on cross-origin upload requests. Defaults to `false`. */
  withCredentials?: boolean | undefined
  /** Hook called before each XHR request (ideal for refreshing auth headers). */
  onBeforeRequest?: XHRUploadOptions<Meta, Body>['onBeforeRequest'] | undefined
  /**
   * Parse custom or non-JSON server responses (for example `() => ({})` for a
   * `204 No Content` endpoint).
   */
  getResponseData?: XHRUploadOptions<Meta, Body>['getResponseData'] | undefined
  /**
   * Enable best-effort client-side image compression via `@uppy/compressor`
   * before upload. Defaults to `true`. Toggling `compress` applies to
   * subsequent uploads; updating compression parameters (`quality`,
   * `maxWidth`, `maxHeight`, `mimeType`, `convertSize`) applies to subsequent
   * image compressions.
   */
  compress?: boolean | undefined
  /**
   * JPEG/WebP output quality from `0` to `1` when `compress` is enabled.
   * Defaults to `0.8`.
   */
  quality?: number | undefined
  /**
   * Maximum output width in pixels when `compress` is enabled. Defaults to
   * `4096` (to stay within mobile canvas limits). Pass `Infinity` to disable.
   */
  maxWidth?: number | undefined
  /**
   * Maximum output height in pixels when `compress` is enabled. Defaults to
   * `4096` (to stay within mobile canvas limits). Pass `Infinity` to disable.
   */
  maxHeight?: number | undefined
  /**
   * Output MIME type when `compress` is enabled (for example `'image/webp'` or
   * `'image/jpeg'`). Defaults to `'auto'` (keeps source format).
   */
  mimeType?: string | undefined
  /**
   * PNG files larger than this byte threshold are converted to JPEG (with a
   * white background) when `compress` is enabled. Pass `Infinity` to keep
   * large PNGs as PNG. Defaults to `5_000_000` (5 MB).
   */
  convertSize?: number | undefined
  /**
   * Client-side UX restrictions (always enforce MIME types and size limits on
   * your server too). `allowedFileTypes` defaults to
   * `['image/jpeg', 'image/png', 'image/webp']` to match `@uppy/compressor`
   * and avoid SVG stored XSS or flattening animated GIFs. Note that
   * CompressorJS also flattens animated WebP/APNG; if you need animation or
   * SVG/AVIF passthrough, set `compress={false}` and validate files on your
   * server.
   */
  restrictions?: Partial<Restrictions> | undefined
  /** Automatically start uploading as soon as images are added. Defaults to `false`. */
  autoProceed?: boolean | undefined
  /**
   * Called when an upload batch finishes with at least one succeeded or failed
   * file (empty cancellation batches are ignored). Check `result.failed` as
   * well as `result.successful`.
   */
  onComplete?: ((result: UploadResult<Meta, Body>) => void) | undefined
  /** Called whenever a file fails to upload. */
  onUploadError?: UppyEventMap<Meta, Body>['upload-error'] | undefined
}

export type ControlledImageUploaderProps<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
> = ImageUploaderCommonProps &
  ControlledOnlyProps<M, B> &
  Neverify<EndpointOnlyProps>

export type EndpointImageUploaderProps = ImageUploaderCommonProps &
  EndpointOnlyProps &
  Neverify<ControlledOnlyProps>

export type ImageUploaderProps<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
> = ControlledImageUploaderProps<M, B> | EndpointImageUploaderProps

interface CompressionConfig {
  quality: number
  maxWidth: number
  maxHeight: number
  mimeType: string
  convertSize: number
}

function buildCompressorOptions(config: CompressionConfig) {
  return {
    quality: config.quality,
    maxWidth: config.maxWidth,
    maxHeight: config.maxHeight,
    mimeType: config.mimeType,
    convertSize: config.convertSize,
  }
}

function EndpointImageUploader({
  endpoint,
  id,
  method,
  fieldName,
  formData,
  headers,
  withCredentials,
  onBeforeRequest,
  getResponseData,
  compress = true,
  quality = DEFAULT_QUALITY,
  maxWidth = DEFAULT_MAX_DIMENSION,
  maxHeight = DEFAULT_MAX_DIMENSION,
  mimeType = 'auto',
  convertSize = DEFAULT_CONVERT_SIZE,
  restrictions,
  autoProceed = false,
  label = 'Drop images here, or click to browse',
  note,
  className,
  disabled = false,
  onComplete,
  onUploadError,
}: EndpointImageUploaderProps) {
  const reactId = useId()
  const uppyId = id ?? `uppy-image-${reactId.replace(/[^\w-]/g, '')}`
  const [uppy, setUppy] = useState<Uppy<Meta, Body> | null>(null)
  const restrictionsKey = JSON.stringify(restrictions ?? {})

  // Callbacks and initial config read the latest props without recreating Uppy.
  const latest = useRef({
    headers,
    onBeforeRequest,
    getResponseData,
    onComplete,
    onUploadError,
    autoProceed,
    restrictionsKey,
    compress,
    quality,
    maxWidth,
    maxHeight,
    mimeType,
    convertSize,
  })
  useEffect(() => {
    latest.current = {
      headers,
      onBeforeRequest,
      getResponseData,
      onComplete,
      onUploadError,
      autoProceed,
      restrictionsKey,
      compress,
      quality,
      maxWidth,
      maxHeight,
      mimeType,
      convertSize,
    }
  })

  const defaultRestrictions = useRef<Restrictions | undefined>(undefined)
  const activeUppyRef = useRef<Uppy<Meta, Body> | null>(null)
  useEffect(() => {
    const initial = latest.current
    const instance = new Uppy<Meta, Body>({ id: uppyId })
    defaultRestrictions.current = instance.opts.restrictions

    instance.setOptions({
      autoProceed: initial.autoProceed,
      restrictions: {
        ...defaultRestrictions.current,
        allowedFileTypes: DEFAULT_ALLOWED_IMAGE_TYPES,
        ...JSON.parse(initial.restrictionsKey),
      },
    })

    instance.use(XHRUpload, {
      endpoint,
      ...(method !== undefined && { method }),
      ...(fieldName !== undefined && { fieldName }),
      ...(formData !== undefined && { formData }),
      ...(withCredentials !== undefined && { withCredentials }),
      headers: (file) => {
        const { headers } = latest.current
        return typeof headers === 'function'
          ? headers(file)
          : headers
            ? { ...headers }
            : {}
      },
      onBeforeRequest: (xhr, retryCount, files) =>
        latest.current.onBeforeRequest?.(xhr, retryCount, files),
      getResponseData: (xhr) => {
        const { getResponseData } = latest.current
        if (getResponseData) return getResponseData(xhr)
        return undefined as unknown as Body
      },
    })

    if (initial.compress) {
      instance.use(Compressor, {
        limit: DEFAULT_COMPRESSION_LIMIT,
        ...buildCompressorOptions(initial),
      })
    }

    instance.on('complete', (result) => {
      // Ignore empty batches, such as after "Cancel all".
      if (result.successful?.length || result.failed?.length) {
        latest.current.onComplete?.(result)
      }
    })
    instance.on('upload-error', (...args) => {
      latest.current.onUploadError?.(...args)
    })

    activeUppyRef.current = instance
    setUppy(instance)
    return () => {
      if (activeUppyRef.current === instance) {
        activeUppyRef.current = null
      }
      instance.destroy()
      setUppy(null)
    }
  }, [uppyId, endpoint, method, fieldName, formData, withCredentials])

  // Restrictions are merged over image defaults, so a removed key reverts.
  useEffect(() => {
    if (!uppy || uppy !== activeUppyRef.current) return
    uppy.setOptions({
      autoProceed,
      restrictions: {
        ...defaultRestrictions.current,
        allowedFileTypes: DEFAULT_ALLOWED_IMAGE_TYPES,
        ...JSON.parse(restrictionsKey),
      },
    })
  }, [uppy, autoProceed, restrictionsKey])

  // Compression option updates apply without dropping queued files.
  useEffect(() => {
    if (!uppy || uppy !== activeUppyRef.current) return
    const existing = uppy.getPlugin('Compressor')
    if (compress) {
      const opts = buildCompressorOptions({
        quality,
        maxWidth,
        maxHeight,
        mimeType,
        convertSize,
      })
      if (existing) {
        existing.setOptions(opts)
      } else {
        uppy.use(Compressor, {
          limit: DEFAULT_COMPRESSION_LIMIT,
          ...opts,
        })
      }
    } else if (existing) {
      uppy.removePlugin(existing)
    }
  }, [uppy, compress, quality, maxWidth, maxHeight, mimeType, convertSize])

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
      layout="grid"
      label={label}
      note={note}
      className={className}
      showUploadButton={!autoProceed}
      disabled={disabled}
    />
  )
}

/**
 * Image uploader with live thumbnail previews.
 *
 * Pass an HTTP `endpoint` for zero-config uploads via `@uppy/xhr-upload` with
 * raster defaults (`image/jpeg`, `image/png`, `image/webp`) and client-side
 * compression via `@uppy/compressor`. Or pass your own `uppy` instance (for
 * example with `@uppy/aws-s3` or `@uppy/tus`) and configure `restrictions` and
 * `@uppy/compressor` directly on that instance.
 */
export function ImageUploader<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
>(props: ImageUploaderProps<M, B>) {
  if ('uppy' in props && props.uppy !== undefined) {
    const {
      uppy,
      label = 'Drop images here, or click to browse',
      note,
      className,
      showUploadButton = true,
      disabled = false,
    } = props
    return (
      <UppyDropzone
        uppy={uppy}
        layout="grid"
        label={label}
        note={note}
        className={className}
        showUploadButton={showUploadButton}
        disabled={disabled}
      />
    )
  }

  return <EndpointImageUploader {...(props as EndpointImageUploaderProps)} />
}
