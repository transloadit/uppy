import type Uppy from '@uppy/core'
import type { Body, Meta, UploadResult } from '@uppy/core'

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
  const syncStatus = (result?: UploadResult<Meta, Body>) => {
    const files = uppy.getFiles()
    const { currentUploads, totalProgress } = uppy.getState()
    const uploading = Object.keys(currentUploads).length > 0
    if (files.length === 0) onStatusChange('init')
    else if (uploading) {
      const { isAllPaused } = uppy.getObjectOfFilesPerState()
      onStatusChange(isAllPaused ? 'paused' : 'uploading')
    } else if (result?.failed?.length || files.some((file) => file.error)) {
      onStatusChange('error')
    } else {
      const successful = new Set(result?.successful?.map((file) => file.id))
      const complete = files.every(
        (file) => file.progress.uploadComplete || successful.has(file.id),
      )
      onStatusChange(complete ? 'complete' : 'ready')
    }
    onProgressChange(uploading ? totalProgress : 0)
  }
  const onFileAdded = () => {
    if (Object.keys(uppy.getState().currentUploads).length === 0) {
      onStatusChange('ready')
    }
  }
  const onFileRemoved = () => syncStatus()
  const onUploadStarted = () => {
    onStatusChange('uploading')
  }
  const onResumeAll = () => {
    onStatusChange('uploading')
  }
  const onComplete = (result?: UploadResult<Meta, Body>) => {
    if (result?.failed?.length || result?.successful?.length) syncStatus(result)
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

  syncStatus()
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
