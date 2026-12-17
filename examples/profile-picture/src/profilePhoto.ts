import Uppy from '@uppy/core'
import { useUppyState } from '@uppy/react'
import XHRUpload from '@uppy/xhr-upload'
import { useEffect, useState } from 'react'

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024

export function createProfilePhotoUppy() {
  return new Uppy({
    // One photo at a time: a newly picked one takes the place of the current
    // one, but only once it has passed the restrictions below.
    singleFile: true,
    autoProceed: true,
    restrictions: {
      allowedFileTypes: ['image/*'],
      maxFileSize: MAX_PHOTO_BYTES,
    },
  }).use(XHRUpload, {
    endpoint: '/api/avatar',
    formData: false,
    // Retry when the network or the server failed, not when the server
    // refused the photo: a refusal would only be refused again, or worse,
    // accepted after the user has moved on.
    shouldRetry: (xhr) => xhr.status === 0 || xhr.status >= 500,
  })
}

/**
 * Removing the photo is the user's decision, so this is where the stored copy
 * is deleted. Replacing is different: the endpoint swaps the stored photo
 * itself once the new upload has arrived, so a failed upload costs nothing.
 */
export function removeProfilePhoto(uppy: Uppy, fileId: string) {
  uppy.removeFile(fileId)
  return fetch('/api/avatar', { method: 'DELETE' })
}

export type ProfilePhoto =
  | { status: 'none' }
  | {
      status: 'uploading' | 'saved' | 'failed'
      fileId: string
      /** A local preview, available the moment the file is picked. */
      src: string | undefined
      percent: number
    }

/** The one file Uppy holds, as the page wants to show it. */
export function useProfilePhoto(uppy: Uppy): ProfilePhoto {
  const file = useUppyState(uppy, (state) => Object.values(state.files)[0])

  const data = file?.data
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

  if (!file) return { status: 'none' }
  return {
    status: file.error
      ? 'failed'
      : file.progress.uploadComplete
        ? 'saved'
        : 'uploading',
    fileId: file.id,
    src,
    percent: file.progress.percentage ?? 0,
  }
}
