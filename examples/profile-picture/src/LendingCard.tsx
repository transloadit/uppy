import type { ProfilePhoto } from './profilePhoto'

import {
  useDropzone,
  useFileInput,
  useUppyContext,
  useUppyEvent,
} from '@uppy/react'
import { useCallback, useState } from 'react'

import { Avatar } from './Avatar'
import { removeProfilePhoto } from './profilePhoto'

interface LendingCardProps {
  member: { name: string; street: string; since: string }
  photo: ProfilePhoto
}

export function LendingCard({ member, photo }: LendingCardProps) {
  const { uppy } = useUppyContext()
  const hasPhoto = photo.status !== 'none'

  // Dropping a file on the photo, or clicking it, adds it to Uppy.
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
    useCallback((file) => setRefused(file?.name ?? 'That file'), []),
  )
  useUppyEvent(
    uppy,
    'file-added',
    useCallback(() => setRefused(undefined), []),
  )

  return (
    <section
      aria-labelledby="lending-card-name"
      className="rounded-md border-[1.5px] border-ink bg-panel"
    >
      <div className="pegboard relative rounded-t-[5px] border-b-[1.5px] border-ink px-6 pt-12 pb-9">
        {/* the peg the card hangs from */}
        <span
          aria-hidden="true"
          className="absolute top-4 left-1/2 size-3.5 -translate-x-1/2 rounded-full border-[1.5px] border-ink bg-panel"
        />

        <input {...getDropInputProps()} className="hidden" />
        <div
          {...getRootProps()}
          role="button"
          tabIndex={0}
          aria-label={hasPhoto ? 'Change profile photo' : 'Add a profile photo'}
          className="relative mx-auto block size-44 cursor-pointer rounded-full bg-panel"
        >
          <span className="pointer-events-none block">
            <Avatar
              name={member.name}
              src={hasPhoto ? photo.src : undefined}
              size="lg"
            />
          </span>
          <PhotoRing photo={photo} isDragging={isDragging} />
          {isDragging && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-full bg-ink/75 px-6 text-center font-semibold text-panel">
              Drop to use this photo
            </span>
          )}
        </div>
      </div>

      <div className="px-6 pt-5 pb-6">
        <h2 id="lending-card-name" className="display text-3xl font-bold">
          {member.name}
        </h2>
        <p className="mt-1 text-steel">{member.street}</p>
        <p className="text-steel">Lending since {member.since}</p>

        <div className="mt-5 flex flex-wrap gap-3">
          <input {...getInputProps()} className="hidden" />
          <button
            {...getButtonProps()}
            className="cursor-pointer rounded-md border-[1.5px] border-ink bg-ink px-4 py-2 font-semibold text-panel transition-colors hover:bg-enamel"
          >
            {hasPhoto ? 'Change photo' : 'Add a photo'}
          </button>
          {hasPhoto && (
            <button
              type="button"
              onClick={() => removeProfilePhoto(uppy, photo.fileId)}
              className="cursor-pointer rounded-md border-[1.5px] border-ink px-4 py-2 font-semibold transition-colors hover:bg-galv"
            >
              Remove photo
            </button>
          )}
        </div>

        <p role="status" className="mt-4 min-h-12 text-[15px] text-steel">
          {photo.status === 'none' &&
            'Drop an image on the circle, or choose one. JPG, PNG, WebP or GIF, up to 5 MB.'}
          {photo.status === 'uploading' && `Uploading, ${photo.percent}%`}
          {photo.status === 'saved' &&
            'Photo saved. Neighbours see it from now on.'}
          {photo.status === 'failed' && (
            <>
              <span className="text-brick">The upload didn’t finish. </span>
              <button
                type="button"
                onClick={() => uppy.retryUpload(photo.fileId)}
                className="cursor-pointer font-semibold text-ink underline underline-offset-2"
              >
                Try again
              </button>
            </>
          )}
        </p>

        {refused && (
          <p role="alert" className="mt-1 text-[15px] text-brick">
            {refused} can’t be used. Choose an image up to 5 MB.
            {hasPhoto && ' Your current photo is unchanged.'}
          </p>
        )}
      </div>
    </section>
  )
}

/** The ring round the photo: an invitation, then progress, then the result. */
function PhotoRing({
  photo,
  isDragging,
}: {
  photo: ProfilePhoto
  isDragging: boolean
}) {
  const track = isDragging
    ? 'stroke-hiviz'
    : {
        none: 'stroke-steel',
        uploading: 'stroke-ink/15',
        saved: 'stroke-enamel',
        failed: 'stroke-brick',
      }[photo.status]

  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      className="pointer-events-none absolute -top-2.5 -left-2.5 size-[calc(100%+1.25rem)] -rotate-90"
    >
      <circle
        cx="50"
        cy="50"
        r="48"
        fill="none"
        strokeWidth={isDragging ? 3.5 : 2.5}
        strokeDasharray={
          photo.status === 'none' && !isDragging ? '2.5 4' : undefined
        }
        className={`${track} transition-[stroke] duration-200`}
      />
      {photo.status === 'uploading' && (
        <circle
          cx="50"
          cy="50"
          r="48"
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - photo.percent}
          className="stroke-hiviz transition-[stroke-dashoffset] duration-300"
        />
      )}
    </svg>
  )
}
