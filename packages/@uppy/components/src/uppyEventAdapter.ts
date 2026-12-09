import type Uppy from '@uppy/core'
import type { Body, Meta, UploadResult, UppyFile } from '@uppy/core'

import type { UploadStatus } from './types.js'

const hasRetryableError = (file: UppyFile<Meta, Body>) =>
  Boolean(file.error && !file.missingRequiredMetaFields?.length)

export function createUppyEventAdapter({
  uppy,
  onStatusChange,
  onProgressChange,
}: {
  uppy: Uppy
  onStatusChange: (status: UploadStatus) => void
  onProgressChange: (progress: number) => void
}): { cleanup: () => void } {
  let lastStatus: UploadStatus | undefined
  let lastProgress: number | undefined
  let lastCompletedFiles: ReturnType<Uppy['getState']>['files'] | undefined

  const setStatus = (status: UploadStatus) => {
    if (status !== lastStatus) {
      lastStatus = status
      onStatusChange(status)
    }
  }

  const setProgress = (progress: number) => {
    if (progress !== lastProgress) {
      lastProgress = progress
      onProgressChange(progress)
    }
  }

  const syncStatus = (result?: UploadResult<Meta, Body>) => {
    const files = uppy.getFiles()
    const { currentUploads, totalProgress } = uppy.getState()
    const uploading = Object.keys(currentUploads).length > 0
    if (files.length === 0) {
      setStatus('init')
    } else if (uploading) {
      const { isAllPaused } = uppy.getObjectOfFilesPerState()
      setStatus(isAllPaused ? 'paused' : 'uploading')
    } else {
      const fileIDs = new Set(files.map((file) => file.id))
      const failedInResult = result?.failed?.some(
        (file) =>
          fileIDs.has(file.id) && !file.missingRequiredMetaFields?.length,
      )
      if (failedInResult || files.some(hasRetryableError)) {
        setStatus('error')
      } else {
        const successful = new Set(result?.successful?.map((file) => file.id))
        const complete = files.every(
          (file) =>
            (file.progress.uploadComplete && !file.progress.postprocess) ||
            successful.has(file.id),
        )
        setStatus(complete ? 'complete' : 'ready')
      }
    }
    setProgress(uploading ? totalProgress : 0)
  }

  const syncCurrentStatus = () => syncStatus()
  const onUploadStarted = () => {
    setStatus('uploading')
    setProgress(uppy.getState().totalProgress)
  }
  const onComplete = (result?: UploadResult<Meta, Body>) => {
    // If a prior `complete` listener mutated `files` (e.g. `resetProgress()`),
    // trust the live file state rather than the pre-listener `result` snapshot.
    const useResult =
      lastCompletedFiles === undefined ||
      uppy.getState().files === lastCompletedFiles
    lastCompletedFiles = undefined
    syncStatus(useResult ? result : undefined)
  }
  const onCancelAll = () => {
    lastCompletedFiles = undefined
    setStatus('init')
    setProgress(0)
  }
  const onProgress = (p: number) => {
    if (Object.keys(uppy.getState().currentUploads).length > 0) {
      setProgress(p)
    }
  }
  const onStateUpdate = (
    prevState: ReturnType<Uppy['getState']>,
    nextState: ReturnType<Uppy['getState']>,
  ) => {
    const prevUploads = Object.keys(prevState.currentUploads)
    const nextUploads = Object.keys(nextState.currentUploads)

    if (prevUploads.length > 0 && nextUploads.length === 0) {
      lastCompletedFiles = nextState.files
      const successful = prevUploads.flatMap(
        (id) => prevState.currentUploads[id]?.result?.successful ?? [],
      )
      const failed = prevUploads.flatMap(
        (id) => prevState.currentUploads[id]?.result?.failed ?? [],
      )
      syncStatus(
        successful.length > 0 || failed.length > 0
          ? { successful, failed }
          : undefined,
      )
      return
    }

    if (
      prevState.files !== nextState.files ||
      prevState.currentUploads !== nextState.currentUploads
    ) {
      syncStatus()
    }
  }

  syncStatus()
  uppy.on('state-update', onStateUpdate)
  uppy.on('file-added', syncCurrentStatus)
  uppy.on('file-removed', syncCurrentStatus)
  uppy.on('progress', onProgress)
  uppy.on('upload', onUploadStarted)
  uppy.on('complete', onComplete)
  uppy.on('error', syncCurrentStatus)
  uppy.on('cancel-all', onCancelAll)
  uppy.on('pause-all', syncCurrentStatus)
  uppy.on('resume-all', syncCurrentStatus)
  uppy.on('upload-pause', syncCurrentStatus)

  return {
    cleanup: () => {
      uppy.off('state-update', onStateUpdate)
      uppy.off('file-added', syncCurrentStatus)
      uppy.off('file-removed', syncCurrentStatus)
      uppy.off('progress', onProgress)
      uppy.off('upload', onUploadStarted)
      uppy.off('complete', onComplete)
      uppy.off('error', syncCurrentStatus)
      uppy.off('cancel-all', onCancelAll)
      uppy.off('pause-all', syncCurrentStatus)
      uppy.off('resume-all', syncCurrentStatus)
      uppy.off('upload-pause', syncCurrentStatus)
    },
  }
}
