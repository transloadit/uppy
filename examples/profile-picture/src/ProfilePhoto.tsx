import {
  useDropzone,
  useFileInput,
  useUppyContext,
  useUppyEvent,
  useUppyState,
} from '@uppy/react'
import { useCallback, useEffect, useState } from 'react'

const button =
  'min-h-11 cursor-pointer rounded-lg px-4 font-medium transition-colors duration-200'

export function ProfilePhoto() {
  const { uppy } = useUppyContext()

  // With `singleFile`, Uppy holds one file at most: the current photo.
  const file = useUppyState(uppy, (state) => Object.values(state.files)[0])
  const src = usePreview(file?.data)

  // Dropping a file on the circle, or clicking it, adds it to Uppy.
  const [isDragging, setIsDragging] = useState(false)
  const startDragging = useCallback(() => setIsDragging(true), [])
  const stopDragging = useCallback(() => setIsDragging(false), [])
  const { getRootProps, getInputProps: getDropInputProps } = useDropzone({
    onDragEnter: startDragging,
    onDragLeave: stopDragging,
    onDrop: stopDragging,
  })
  // So does the button.
  const { getButtonProps, getInputProps } = useFileInput()

  // A headless UI shows no Uppy messages of its own, so say when a file was refused.
  const [refused, setRefused] = useState<string>()
  useUppyEvent(
    uppy,
    'restriction-failed',
    useCallback(
      (refusedFile) => setRefused(refusedFile?.name ?? 'That file'),
      [],
    ),
  )
  useUppyEvent(
    uppy,
    'file-added',
    useCallback(() => setRefused(undefined), []),
  )

  // Removing the photo is the user's decision, so this is where the stored
  // copy is deleted. Replacing needs no call: the endpoint swaps the stored
  // photo once the new upload has arrived, so a failed upload costs nothing.
  function removePhoto(fileId: string) {
    uppy.removeFile(fileId)
    fetch('/api/avatar', { method: 'DELETE' })
  }

  const status = !file
    ? 'none'
    : file.error
      ? 'failed'
      : file.progress.uploadComplete
        ? 'saved'
        : 'uploading'
  const percent = file?.progress.percentage ?? 0

  return (
    <section
      aria-label="Profile photo"
      className="my-8 rounded-2xl border border-slate-200 bg-white p-8 text-center"
    >
      <input {...getDropInputProps()} className="hidden" />
      <div
        {...getRootProps()}
        role="button"
        tabIndex={0}
        aria-label={file ? 'Change profile photo' : 'Add a profile photo'}
        className="relative mx-auto size-36 cursor-pointer rounded-full"
      >
        <span
          className={`pointer-events-none grid size-full place-items-center overflow-hidden rounded-full bg-slate-100 text-sm text-slate-600 transition-opacity duration-200 ${
            status === 'uploading' ? 'opacity-60' : ''
          }`}
        >
          {src ? (
            <img
              src={src}
              alt="Your avatar"
              className="size-full object-cover"
            />
          ) : (
            <span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
                className="mx-auto mb-1 size-9"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21a8 8 0 0 1 16 0" />
              </svg>
              Drop a photo here
            </span>
          )}
        </span>
        <Ring status={status} percent={percent} isDragging={isDragging} />
      </div>

      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <input {...getInputProps()} className="hidden" />
        <button
          {...getButtonProps()}
          className={`${button} bg-green-700 text-white hover:bg-green-800`}
        >
          {file ? 'Change photo' : 'Choose a photo'}
        </button>
        {file && (
          <button
            type="button"
            onClick={() => removePhoto(file.id)}
            className={`${button} border border-slate-300 hover:bg-slate-100`}
          >
            Remove photo
          </button>
        )}
      </div>

      <p role="status" className="mt-4 min-h-6 text-sm text-slate-600">
        {status === 'none' && 'JPG, PNG, WebP or GIF, up to 5 MB.'}
        {status === 'uploading' && `Uploading, ${percent}%`}
        {status === 'saved' && (
          <span className="text-green-700">Photo saved.</span>
        )}
        {status === 'failed' && file && (
          <>
            <span className="text-red-700">The upload didn’t finish. </span>
            <button
              type="button"
              onClick={() => uppy.retryUpload(file.id)}
              className="cursor-pointer font-medium text-slate-900 underline"
            >
              Try again
            </button>
          </>
        )}
      </p>

      {refused && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {refused} can’t be used. Choose an image up to 5 MB.
          {file && ' Your current photo is unchanged.'}
        </p>
      )}
    </section>
  )
}

const ringTone = {
  none: 'stroke-slate-400',
  uploading: 'stroke-slate-200',
  saved: 'stroke-green-600',
  failed: 'stroke-red-600',
}

/** The ring round the photo: an invitation, then progress, then the result. */
function Ring({
  status,
  percent,
  isDragging,
}: {
  status: keyof typeof ringTone
  percent: number
  isDragging: boolean
}) {
  const circle = { cx: 50, cy: 50, r: 48, fill: 'none' }
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      className="pointer-events-none absolute -top-2 -left-2 size-[calc(100%+1rem)] -rotate-90"
    >
      <circle
        {...circle}
        strokeWidth={isDragging ? 3.5 : 2.5}
        strokeDasharray={status === 'none' && !isDragging ? '2.5 4' : undefined}
        className={`${isDragging ? 'stroke-green-600' : ringTone[status]} transition-[stroke] duration-200`}
      />
      {status === 'uploading' && (
        <circle
          {...circle}
          strokeWidth="3.5"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - percent}
          className="stroke-green-600 transition-[stroke-dashoffset] duration-300"
        />
      )}
    </svg>
  )
}

/** A local preview, available the moment the file is picked. */
function usePreview(data: unknown) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    if (!(data instanceof Blob)) {
      setSrc(undefined)
      return
    }
    const url = URL.createObjectURL(data)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [data])
  return src
}
