import type Uppy from '@uppy/core'
import type { UppyEventMap } from '@uppy/core'

import type { UploadStatus } from './types.js'

export function createUppyEventAdapter({
  uppy,
  onStatusChange,
  onProgressChange,
}: {
  uppy: Uppy
  onStatusChange: (status: UploadStatus) => void
  onProgressChange: (progress: number) => void
}): { cleanup: () => void } {
  // Failed files that upload() retries: not those missing required metadata.
  const hasRetryableFiles = () =>
    uppy
      .getFiles()
      .some((file) => file.error && !file.missingRequiredMetaFields?.length)

  const onFileAdded = () => {
    onStatusChange('ready')
  }
  const onFileRemoved = () => {
    if (uppy.getFiles().length === 0) {
      onStatusChange('init')
    }
  }
  const onUploadStarted = () => {
    onStatusChange('uploading')
  }
  const onResumeAll = () => {
    onStatusChange('uploading')
  }
  const onComplete: UppyEventMap<any, any>['complete'] = (result) => {
    // Single-file retries complete on their own: wait for the last upload.
    if (Object.keys(uppy.getState().currentUploads).length > 0) return
    const files = uppy.getFiles()
    // An uploader may resolve without emitting upload-success.
    const uploaded = new Set(result?.successful?.map((file) => file.id))
    if (files.length === 0) {
      // e.g. a 'complete' listener cleared them, or nothing was uploaded.
      onStatusChange('init')
    } else if (
      // A file still waits to be uploaded, or a cancelled upload left failed
      // ones: let the button start the next upload.
      files.some(
        (file) =>
          !file.progress.uploadComplete &&
          !uploaded.has(file.id) &&
          !file.error,
      ) ||
      (!result?.successful?.length &&
        !result?.failed?.length &&
        files.some((file) => file.error))
    ) {
      onStatusChange('ready')
    } else if (hasRetryableFiles()) {
      onStatusChange('error')
    } else {
      onStatusChange('complete')
    }
    onProgressChange(0)
  }
  const onError = () => {
    onStatusChange('error')
    onProgressChange(0)
  }
  const onCancelAll = () => {
    onStatusChange('init')
    onProgressChange(0)
  }
  const onPauseAll = () => {
    onStatusChange('paused')
  }
  const onProgress = (p: number) => {
    onProgressChange(p)
  }

  // Start from the current state, so a provider that mounts after files were
  // added (or switches to another Uppy instance) doesn't report 'init'.
  const { isAllPaused, isAllComplete, isAllErrored } =
    uppy.getObjectOfFilesPerState()
  // A failed file has started and not completed, but is no longer uploading.
  const isUploadInProgress =
    Object.keys(uppy.getState().currentUploads).length > 0
  if (uppy.getFiles().length === 0) onStatusChange('init')
  else if (isUploadInProgress)
    onStatusChange(isAllPaused ? 'paused' : 'uploading')
  else if (isAllComplete) onStatusChange('complete')
  else if (isAllErrored || hasRetryableFiles()) onStatusChange('error')
  else onStatusChange('ready')
  onProgressChange(isUploadInProgress ? uppy.getState().totalProgress : 0)

  uppy.on('file-added', onFileAdded)
  uppy.on('file-removed', onFileRemoved)
  uppy.on('progress', onProgress)
  uppy.on('upload', onUploadStarted)
  uppy.on('complete', onComplete)
  uppy.on('error', onError)
  uppy.on('cancel-all', onCancelAll)
  uppy.on('pause-all', onPauseAll)
  uppy.on('resume-all', onResumeAll)

  return {
    cleanup: () => {
      uppy.off('file-added', onFileAdded)
      uppy.off('file-removed', onFileRemoved)
      uppy.off('progress', onProgress)
      uppy.off('upload', onUploadStarted)
      uppy.off('complete', onComplete)
      uppy.off('error', onError)
      uppy.off('cancel-all', onCancelAll)
      uppy.off('pause-all', onPauseAll)
      uppy.off('resume-all', onResumeAll)
    },
  }
}
