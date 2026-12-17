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
  showUploadButton: boolean
  disabled: boolean
}

function DropzoneSurface({
  label,
  note,
  className,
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
        <Upload className="size-8 text-muted-foreground" aria-hidden="true" />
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
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {files.map((file) => {
            const pct = Math.min(
              100,
              Math.max(0, Math.round(file.progress?.percentage ?? 0)),
            )
            const isComplete = Boolean(file.progress?.uploadComplete)
            const hasError = Boolean(file.error)
            const sizeLabel = formatBytes(file.size)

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
                    ) : (
                      <FileIcon
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {file.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {sizeLabel}
                        {isComplete
                          ? `${sizeLabel ? ' · ' : ''}Uploaded`
                          : file.isPaused
                            ? `${sizeLabel ? ' · ' : ''}Paused`
                            : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!hasError ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {pct}%
                      </span>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={isUploading}
                      aria-label={`Remove ${file.name}`}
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
                    value={pct}
                    aria-label={`Upload progress for ${file.name}`}
                  />
                )}
              </li>
            )
          })}
        </ul>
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
                ? 'Uploading...'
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
        showUploadButton={showUploadButton}
        disabled={disabled}
      />
    </UppyContextProvider>
  )
}
