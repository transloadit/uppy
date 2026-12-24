'use client'

import type { Body, Meta, Uppy } from '@uppy/core'
import type { KeyboardEvent, ReactNode } from 'react'

import {
  UppyContextProvider,
  useDropzone,
  useUppyContext,
  useUppyEvent,
  useUppyState,
} from '@uppy/react'
import {
  AlertCircle,
  CheckCircle2,
  File as FileIcon,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

function formatBytes(bytes: number | null): string {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

const RASTER_IMAGE = /^image\/(jpe?g|gif|png|bmp|webp|avif)$/i
const SAFE_DATA_IMAGE = /^data:image\/(jpe?g|gif|png|bmp|webp|avif);base64,/i

type PreviewKind = 'data' | 'blob' | 'http'

function classifyPreviewUrl(url: string): PreviewKind | null {
  if (!url) return null
  if (SAFE_DATA_IMAGE.test(url)) return 'data'
  try {
    const { protocol } = new URL(url, 'https://example.invalid')
    if (protocol === 'blob:') return 'blob'
    if (protocol === 'https:' || protocol === 'http:') return 'http'
    return null
  } catch {
    return null
  }
}

interface FileThumbnailProps {
  data: unknown
  type: string
  isRemote: boolean
  preview: string | undefined
}

function FileThumbnail({ data, type, isRemote, preview }: FileThumbnailProps) {
  const trimmedPreview = preview?.trim() ?? ''
  const previewKind = classifyPreviewUrl(trimmedPreview)
  const safeExternalPreview = previewKind ? trimmedPreview : null

  const [previewEntry, setPreviewEntry] = useState<{
    blob: Blob
    mime: string
    url: string
  } | null>(null)
  const [prevSource, setPrevSource] = useState({
    preview: trimmedPreview,
    data,
  })
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (prevSource.preview !== trimmedPreview || prevSource.data !== data) {
    setPrevSource({ preview: trimmedPreview, data })
    setFailedSrc(null)
  }

  const activeExternalPreview =
    safeExternalPreview && failedSrc !== safeExternalPreview
      ? safeExternalPreview
      : null
  const blob =
    !isRemote && !activeExternalPreview && data instanceof Blob ? data : null
  const rawMime = (type || (blob ? blob.type : ''))
    .split(';', 1)[0]!
    .trim()
    .toLowerCase()
  const safeMime = blob && RASTER_IMAGE.test(rawMime) ? rawMime : null

  useEffect(() => {
    if (!blob || !safeMime) {
      setPreviewEntry(null)
      return undefined
    }
    // A blob URL opened as a document (e.g. "Open image in new tab") is
    // rendered as its MIME type, so an SVG or HTML blob would run scripts
    // with the app's origin. Only raster types get a URL, re-typed to the
    // validated raster MIME regardless of the Blob's own type.
    const url = URL.createObjectURL(blob.slice(0, blob.size, safeMime))
    setPreviewEntry({ blob, mime: safeMime, url })
    return () => {
      URL.revokeObjectURL(url)
      setPreviewEntry((current) => (current?.url === url ? null : current))
    }
  }, [blob, safeMime])

  const localUrl =
    previewEntry && previewEntry.blob === blob && previewEntry.mime === safeMime
      ? previewEntry.url
      : null
  const src = activeExternalPreview ?? localUrl
  const isHttpPreview = activeExternalPreview !== null && previewKind === 'http'

  if (src && failedSrc !== src) {
    return (
      <img
        key={src}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy={isHttpPreview ? 'no-referrer' : undefined}
        className="size-full object-cover"
        onError={() => setFailedSrc(src)}
      />
    )
  }

  const isImage = rawMime.startsWith('image/') || safeExternalPreview !== null
  return (
    <div className="flex size-full items-center justify-center">
      {isImage ? (
        <ImageIcon
          className="size-8 text-muted-foreground"
          aria-hidden="true"
        />
      ) : (
        <FileIcon className="size-8 text-muted-foreground" aria-hidden="true" />
      )}
    </div>
  )
}

interface FileDisplayInput {
  name?: string | undefined
  size: number | null
  error?: string | null | undefined
  isPaused?: boolean | undefined
  progress?:
    | {
        percentage?: number | undefined
        uploadComplete?: boolean | undefined
        preprocess?:
          | {
              mode: 'determinate'
              message: string
              value: number
            }
          | {
              mode: 'indeterminate'
              message?: string | undefined
              value?: 0 | undefined
            }
          | undefined
      }
    | undefined
}

function getFileDisplayState(file: FileDisplayInput) {
  const fileName = file.name || 'file'
  const pct = Math.min(
    100,
    Math.max(0, Math.round(file.progress?.percentage ?? 0)),
  )
  const isComplete = Boolean(file.progress?.uploadComplete)
  const hasError = Boolean(file.error)
  const preprocess = file.progress?.preprocess
  const isPreprocessing = Boolean(preprocess) && !hasError && !isComplete
  const preprocessLabel = preprocess?.message || 'Preparing...'
  const progressValue = isPreprocessing
    ? preprocess?.mode === 'determinate'
      ? Math.min(100, Math.max(0, Math.round(preprocess.value * 100)))
      : null
    : pct
  const sizeLabel = formatBytes(file.size)

  return {
    fileName,
    pct,
    isComplete,
    hasError,
    isPreprocessing,
    preprocessLabel,
    progressValue,
    sizeLabel,
  }
}

export interface UppyDropzoneProps<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
> {
  /** Uppy instance managing files, restrictions, and uploads. */
  uppy: Uppy<M, B>
  /** Primary prompt displayed inside the drop area. */
  label?: ReactNode | undefined
  /** Optional helper text shown below the primary prompt (e.g. file limits). */
  note?: ReactNode | undefined
  /** Optional wrapper class name. */
  className?: string | undefined
  /**
   * File queue layout. `'list'` renders a vertical file list; `'grid'` renders
   * a responsive thumbnail grid ideal for image uploads. Defaults to `'list'`.
   */
  layout?: 'list' | 'grid' | undefined
  /**
   * Show the Upload button in the footer. Set to `false` when using
   * `autoProceed: true` (active Cancel, Pause/Resume, and Retry controls still
   * render when relevant).
   */
  showUploadButton?: boolean | undefined
  /** Disable adding files through this dropzone. */
  disabled?: boolean | undefined
}

interface DropzoneSurfaceProps {
  label: ReactNode
  note: ReactNode
  className?: string | undefined
  layout: 'list' | 'grid'
  showUploadButton: boolean
  disabled: boolean
}

function DropzoneSurface({
  label,
  note,
  className,
  layout,
  showUploadButton,
  disabled,
}: DropzoneSurfaceProps) {
  const { uppy } = useUppyContext()
  const rawId = useId()
  const inputId = `uppy-dropzone-input-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [isDragging, setIsDragging] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [restrictionEvent, clearRestriction] = useUppyEvent(
    uppy,
    'restriction-failed',
  )

  const filesMap = useUppyState(uppy, (state) => state.files)
  const currentUploads = useUppyState(uppy, (state) => state.currentUploads)
  const capabilities = useUppyState(uppy, (state) => state.capabilities)
  // Re-render when `uppy.setOptions({ restrictions })` updates accept/multiple.
  useUppyState(uppy, () => uppy.opts.restrictions)
  const files = Object.values(filesMap)

  useEffect(() => {
    if (disabled) {
      dragDepth.current = 0
      setIsDragging(false)
    }
  }, [disabled])

  const clearErrors = () => {
    clearRestriction()
    setActionError(null)
  }

  // Errors belong to the Uppy instance they came from.
  const currentUppy = useRef(uppy)
  useEffect(() => {
    if (currentUppy.current === uppy) return
    currentUppy.current = uppy
    clearErrors()
  })

  const { getRootProps, getInputProps } = useDropzone({
    noClick: true,
    onDragEnter() {
      if (disabled) return
      dragDepth.current += 1
      setIsDragging(true)
    },
    onDragLeave() {
      if (disabled) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setIsDragging(false)
    },
    onDrop: clearErrors,
    onFileInputChange: clearErrors,
  })
  const rootProps = getRootProps()
  const inputProps = getInputProps()

  const openFileDialog = () => {
    if (disabled) return
    inputRef.current?.click()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    if (
      event.target === event.currentTarget &&
      (event.key === 'Enter' || event.key === ' ')
    ) {
      event.preventDefault()
      openFileDialog()
    }
  }

  const isUploading = Object.keys(currentUploads).length > 0
  const pausableFiles = files.filter(
    (file) =>
      !file.error &&
      !file.progress?.uploadComplete &&
      Boolean(file.progress?.uploadStarted),
  )
  const isPaused =
    pausableFiles.length > 0 &&
    pausableFiles.every((file) => Boolean(file.isPaused))
  const failedCount = files.filter((file) => Boolean(file.error)).length
  const hasFailed = failedCount > 0
  const pendingCount = files.filter(
    (file) => !file.error && !file.progress?.uploadComplete,
  ).length
  const allUploaded = files.length > 0 && pendingCount === 0 && !hasFailed
  const activePreprocess = files.find(
    (file) =>
      !file.error &&
      !file.progress?.uploadComplete &&
      Boolean(file.progress?.preprocess),
  )?.progress?.preprocess
  const canPauseResume =
    Boolean(capabilities.resumableUploads) &&
    isUploading &&
    pausableFiles.length > 0
  const canCancel = isUploading

  const runAction = (action: () => Promise<unknown>, fallback: string) => {
    clearErrors()
    const startedOn = uppy
    action().catch((error: unknown) => {
      if (currentUppy.current !== startedOn) return
      setActionError(
        error instanceof Error && error.message ? error.message : fallback,
      )
    })
  }

  const handlePauseResume = () => {
    // Pause/resume only actively uploading, non-errored files so failed files
    // in a mixed batch are never cleared and misreported as successful.
    for (const file of pausableFiles) {
      if (Boolean(file.isPaused) === isPaused) {
        uppy.pauseResume(file.id)
      }
    }
  }

  const alertMessage = restrictionEvent[1]?.message ?? actionError
  const showDragging = isDragging && !disabled
  const showUploadAction =
    (showUploadButton || (!isUploading && pendingCount > 0)) &&
    (pendingCount > 0 || isUploading || allUploaded)
  const showFooter =
    files.length > 0 &&
    (showUploadAction || isUploading || hasFailed || allUploaded)

  return (
    <div className={cn('w-full space-y-4', className)}>
      <input
        {...inputProps}
        ref={inputRef}
        id={inputId}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
      />

      <div
        {...rootProps}
        onKeyPress={undefined}
        onClick={openFileDialog}
        onKeyDown={handleKeyDown}
        onDragOver={
          disabled
            ? (event) => {
                event.preventDefault()
                event.stopPropagation()
                if (event.dataTransfer) {
                  event.dataTransfer.dropEffect = 'none'
                }
              }
            : rootProps.onDragOver
        }
        onDrop={
          disabled
            ? (event) => {
                event.preventDefault()
                event.stopPropagation()
              }
            : rootProps.onDrop
        }
        onDropCapture={() => {
          dragDepth.current = 0
          setIsDragging(false)
        }}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          showDragging
            ? 'border-primary bg-primary/5'
            : 'border-border bg-muted/30',
          disabled
            ? 'cursor-not-allowed opacity-50'
            : 'cursor-pointer hover:bg-muted/60',
        )}
      >
        {layout === 'grid' ? (
          <ImagePlus
            className="size-8 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <Upload className="size-8 text-muted-foreground" aria-hidden="true" />
        )}
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">{label}</p>
          {note ? (
            <p className="text-xs text-muted-foreground">{note}</p>
          ) : null}
        </div>
      </div>

      <p role="status" className="sr-only">
        {hasFailed && !isUploading
          ? `${failedCount} ${failedCount === 1 ? 'upload' : 'uploads'} failed`
          : ''}
      </p>

      {alertMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{alertMessage}</span>
        </div>
      ) : null}

      {files.length > 0 ? (
        layout === 'grid' ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(8.5rem,100%),1fr))] gap-3">
            {files.map((file) => {
              const {
                fileName,
                pct,
                isComplete,
                hasError,
                isPreprocessing,
                preprocessLabel,
                progressValue,
                sizeLabel,
              } = getFileDisplayState(file)
              const statusText = isComplete
                ? 'Uploaded'
                : isPreprocessing
                  ? preprocessLabel
                  : file.isPaused
                    ? 'Paused'
                    : !hasError && (isUploading || pct > 0)
                      ? `${pct}%`
                      : ''

              return (
                <li
                  key={file.id}
                  className="min-w-0 overflow-hidden rounded-lg border border-border bg-card"
                >
                  <div className="relative aspect-square bg-muted">
                    <FileThumbnail
                      data={file.data}
                      type={file.type}
                      isRemote={Boolean(file.isRemote)}
                      preview={file.preview}
                    />

                    {isComplete || hasError || isPreprocessing ? (
                      <span
                        className="absolute top-2 left-2 inline-flex size-6 items-center justify-center rounded-full border border-border/60 bg-background/80 shadow-sm backdrop-blur-sm"
                        aria-hidden="true"
                      >
                        {isComplete ? (
                          <CheckCircle2 className="size-3.5 text-primary" />
                        ) : hasError ? (
                          <AlertCircle className="size-3.5 text-destructive" />
                        ) : (
                          <Loader2 className="size-3.5 animate-spin text-foreground motion-reduce:animate-none" />
                        )}
                      </span>
                    ) : null}

                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      disabled={isUploading}
                      aria-label={`Remove ${fileName}`}
                      className="absolute top-2 right-2 size-7 rounded-full border border-border/60 bg-background/80 text-foreground shadow-sm backdrop-blur-sm hover:bg-background"
                      onClick={() => {
                        clearErrors()
                        uppy.removeFile(file.id)
                      }}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>

                  <div className="space-y-1.5 p-2.5">
                    <p
                      className="truncate text-xs font-medium text-foreground"
                      title={fileName}
                    >
                      {fileName}
                    </p>
                    {sizeLabel || statusText ? (
                      <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        {sizeLabel ? (
                          <span className="shrink-0">{sizeLabel}</span>
                        ) : null}
                        {statusText ? (
                          <span
                            className="min-w-0 truncate tabular-nums"
                            title={statusText}
                          >
                            {statusText}
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                    {hasError ? (
                      <p
                        className="line-clamp-2 text-xs text-destructive"
                        title={file.error ?? undefined}
                      >
                        {file.error}
                      </p>
                    ) : (
                      <Progress
                        value={progressValue}
                        className={
                          isPreprocessing && progressValue === null
                            ? 'animate-pulse motion-reduce:animate-none'
                            : undefined
                        }
                        aria-label={
                          isPreprocessing
                            ? `Preparing ${fileName}: ${preprocessLabel}`
                            : `Upload progress for ${fileName}`
                        }
                      />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {files.map((file) => {
              const {
                fileName,
                pct,
                isComplete,
                hasError,
                isPreprocessing,
                preprocessLabel,
                progressValue,
                sizeLabel,
              } = getFileDisplayState(file)

              return (
                <li key={file.id} className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isComplete ? (
                        <CheckCircle2
                          className="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      ) : hasError ? (
                        <AlertCircle
                          className="size-4 shrink-0 text-destructive"
                          aria-hidden="true"
                        />
                      ) : isPreprocessing ? (
                        <Loader2
                          className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                          aria-hidden="true"
                        />
                      ) : (
                        <FileIcon
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {fileName}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {sizeLabel}
                          {isComplete
                            ? `${sizeLabel ? ' · ' : ''}Uploaded`
                            : isPreprocessing
                              ? `${sizeLabel ? ' · ' : ''}${preprocessLabel}`
                              : file.isPaused
                                ? `${sizeLabel ? ' · ' : ''}Paused`
                                : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {!hasError && !isPreprocessing ? (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {pct}%
                        </span>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={isUploading}
                        aria-label={`Remove ${fileName}`}
                        onClick={() => {
                          clearErrors()
                          uppy.removeFile(file.id)
                        }}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {hasError ? (
                    <p className="text-xs text-destructive">{file.error}</p>
                  ) : (
                    <Progress
                      value={progressValue}
                      className={
                        isPreprocessing && progressValue === null
                          ? 'animate-pulse motion-reduce:animate-none'
                          : undefined
                      }
                      aria-label={
                        isPreprocessing
                          ? `Preparing ${fileName}: ${preprocessLabel}`
                          : `Upload progress for ${fileName}`
                      }
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )
      ) : null}

      {showFooter ? (
        <div className="flex flex-wrap items-center gap-2">
          {hasFailed && !isUploading ? (
            <Button
              type="button"
              className="flex-1"
              onClick={() =>
                runAction(
                  () => uppy.retryAll(),
                  'Failed uploads could not be retried.',
                )
              }
            >
              <RotateCcw
                data-icon="inline-start"
                className="size-4"
                aria-hidden="true"
              />
              {`Retry ${failedCount} failed`}
            </Button>
          ) : null}

          {showUploadAction ? (
            <Button
              type="button"
              variant={hasFailed && !isUploading ? 'outline' : 'default'}
              className={hasFailed && !isUploading ? undefined : 'flex-1'}
              disabled={isUploading || allUploaded}
              onClick={() =>
                runAction(() => uppy.upload(), 'Upload could not be started.')
              }
            >
              {isUploading
                ? activePreprocess
                  ? activePreprocess.message || 'Preparing...'
                  : 'Uploading...'
                : allUploaded
                  ? 'Uploaded'
                  : `Upload ${pendingCount} ${pendingCount === 1 ? 'file' : 'files'}`}
            </Button>
          ) : null}

          {canPauseResume ? (
            <Button type="button" variant="outline" onClick={handlePauseResume}>
              {isPaused ? (
                <>
                  <Play
                    data-icon="inline-start"
                    className="size-4"
                    aria-hidden="true"
                  />
                  Resume
                </>
              ) : (
                <>
                  <Pause
                    data-icon="inline-start"
                    className="size-4"
                    aria-hidden="true"
                  />
                  Pause
                </>
              )}
            </Button>
          ) : null}

          {canCancel ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                clearErrors()
                uppy.cancelAll()
              }}
            >
              Cancel all
            </Button>
          ) : null}

          {!isUploading ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                clearErrors()
                uppy.clear()
              }}
            >
              Clear
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function UppyDropzone<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
>({
  uppy,
  label = 'Drop files here, or click to browse',
  note,
  className,
  layout = 'list',
  showUploadButton = true,
  disabled = false,
}: UppyDropzoneProps<M, B>) {
  return (
    <UppyContextProvider
      uppy={uppy as unknown as Uppy<Meta, Record<string, never>>}
    >
      <DropzoneSurface
        label={label}
        note={note}
        className={className}
        layout={layout}
        showUploadButton={showUploadButton}
        disabled={disabled}
      />
    </UppyContextProvider>
  )
}
