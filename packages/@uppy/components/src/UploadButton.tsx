import type Uppy from '@uppy/core'
import type { Body, Meta, UppyFile } from '@uppy/core'

import type { UppyContext } from './types.js'

import { toError } from '@uppy/core/utils'
import { clsx } from 'clsx'

export type UploadButtonProps = {
  ctx: UppyContext
}

function restoreFailedFiles(uppy: Uppy, fileIDs: string[], err: unknown) {
  const error = toError(err)
  const message = error.message || 'Unknown error'
  const activeFileIDs = new Set(
    Object.values(uppy.getState().currentUploads).flatMap(
      (upload) => upload.fileIDs,
    ),
  )
  const patch: Record<string, { error: string }> = {}
  for (const id of fileIDs) {
    if (activeFileIDs.has(id)) continue
    const file = uppy.getFile(id)
    if (
      file &&
      (!file.progress.uploadComplete || Boolean(file.progress.postprocess)) &&
      !file.error
    ) {
      patch[id] = { error: message }
    }
  }
  const restored = Object.keys(patch).length > 0
  if (restored) {
    uppy.patchFilesState(patch)
  }
  if (restored && !uppy.getState().error) {
    uppy.emit('error', error)
  }
}

function trackInFlightUpload(
  uppy: Uppy,
  fileIDs: string[],
  { requireUploadCreated }: { requireUploadCreated: boolean },
) {
  const remaining = new Set(fileIDs)
  let uploadCreated = false
  let enteredFileIDs: Set<string> | undefined

  const onUpload = (_uploadID: string, files: UppyFile<Meta, Body>[]) => {
    uploadCreated = true
    enteredFileIDs = new Set(files.map((file) => file.id))
  }
  const onStateUpdate = (
    _prev: unknown,
    nextState: ReturnType<Uppy['getState']>,
  ) => {
    for (const id of remaining) {
      if (!(id in nextState.files)) {
        remaining.delete(id)
      }
    }
  }
  const onCancelAll = () => {
    remaining.clear()
  }

  uppy.once('upload', onUpload)
  uppy.on('state-update', onStateUpdate)
  uppy.on('cancel-all', onCancelAll)

  return {
    getFailedFileIDs: () => {
      if (requireUploadCreated && !uploadCreated) return []
      return [...remaining].filter(
        (id) => !enteredFileIDs || enteredFileIDs.has(id),
      )
    },
    cleanup: () => {
      uppy.off('upload', onUpload)
      uppy.off('state-update', onStateUpdate)
      uppy.off('cancel-all', onCancelAll)
    },
  }
}

export default function UploadButton(props: UploadButtonProps) {
  const { ctx } = props

  return (
    <div className="uppy-reset uppy:space-y-2">
      <button
        type="button"
        data-uppy-element="upload-button"
        data-state={ctx.status}
        onClick={() => {
          const { uppy } = ctx
          if (!uppy) return
          if (Object.keys(uppy.getState().currentUploads).length > 0) return

          if (ctx.status === 'ready') {
            const validationErrorPatch: Record<string, { error: null }> = {}
            for (const file of uppy.getFiles()) {
              if (
                !file.progress.uploadStarted &&
                file.error &&
                file.missingRequiredMetaFields?.length
              ) {
                validationErrorPatch[file.id] = { error: null }
              }
            }
            if (Object.keys(validationErrorPatch).length > 0) {
              uppy.patchFilesState(validationErrorPatch)
            }

            const candidateFileIDs = uppy
              .getFiles()
              .filter((file) => !file.progress.uploadStarted && !file.error)
              .map((file) => file.id)
            if (candidateFileIDs.length === 0) return

            const tracker = trackInFlightUpload(uppy, candidateFileIDs, {
              requireUploadCreated: true,
            })
            uppy
              .upload()
              .catch((err) => {
                const failedFileIDs = tracker.getFailedFileIDs()
                if (failedFileIDs.length > 0) {
                  restoreFailedFiles(uppy, failedFileIDs, err)
                }
              })
              .finally(() => tracker.cleanup())
          } else if (ctx.status === 'error') {
            const retryFileIDs = uppy
              .getFiles()
              .filter(
                (file) => file.error && !file.missingRequiredMetaFields?.length,
              )
              .map((file) => file.id)
            if (retryFileIDs.length === 0) return

            const tracker = trackInFlightUpload(uppy, retryFileIDs, {
              requireUploadCreated: false,
            })
            uppy
              .retryAll()
              .catch((err) => {
                const failedFileIDs = tracker.getFailedFileIDs()
                if (failedFileIDs.length > 0) {
                  restoreFailedFiles(uppy, failedFileIDs, err)
                }
              })
              .finally(() => tracker.cleanup())
          }
        }}
        className={clsx(
          'uppy:relative uppy:w-full uppy:p-2 uppy:rounded-lg',
          'uppy:text-white uppy:font-medium',
          'uppy:transition-all uppy:overflow-hidden',
          {
            'uppy:bg-red-500 uppy:hover:bg-red-600': ctx.status === 'error',
            'uppy:bg-green-500': ctx.status === 'complete',
            'uppy:bg-blue-500 uppy:hover:bg-blue-600 uppy:disabled:hover:bg-blue-500':
              ctx.status !== 'error' && ctx.status !== 'complete',
          },
          'uppy:disabled:cursor-not-allowed',
        )}
        disabled={
          ctx.status === 'init' ||
          ctx.status === 'uploading' ||
          ctx.status === 'paused' ||
          ctx.status === 'complete'
        }
      >
        <div
          className={clsx(
            'uppy:absolute uppy:inset-0 uppy:origin-left uppy:transition-all',
            {
              'uppy:bg-red-700': ctx.status === 'error',
              'uppy:bg-green-700': ctx.status === 'complete',
              'uppy:bg-blue-700':
                ctx.status !== 'error' && ctx.status !== 'complete',
            },
          )}
          style={{
            transform: `scaleX(${ctx.progress / 100})`,
          }}
        />
        <span className="uppy:relative uppy:z-10">
          {ctx.status === 'uploading' || ctx.status === 'paused'
            ? `Uploaded ${Math.round(ctx.progress)}%`
            : ctx.status === 'error'
              ? 'Retry'
              : ctx.status === 'complete'
                ? 'Complete'
                : 'Upload'}
        </span>
      </button>
      {ctx.status === 'uploading' || ctx.status === 'paused' ? (
        <div className="uppy:flex uppy:gap-2">
          {ctx.uppy?.getState().capabilities.resumableUploads ? (
            <button
              type="button"
              data-uppy-element="pause-button"
              data-state={ctx.status}
              onClick={() => {
                if (ctx.status === 'paused') {
                  ctx.uppy?.resumeAll()
                } else {
                  ctx.uppy?.pauseAll()
                }
              }}
              className={clsx(
                'uppy:w-full uppy:p-2 uppy:rounded-lg uppy:text-amber-500 uppy:bg-gray-50 uppy:hover:bg-amber-50 uppy:font-medium uppy:transition-all',
                {
                  'uppy:text-green-500 uppy:hover:bg-green-50':
                    ctx.status === 'paused',
                },
              )}
            >
              {ctx.status === 'paused' ? 'Resume' : 'Pause'}
            </button>
          ) : null}
          <button
            type="button"
            data-uppy-element="cancel-button"
            className="uppy:w-full uppy:p-2 uppy:rounded-lg uppy:text-red-500 uppy:bg-gray-50 uppy:hover:bg-red-50 uppy:font-medium uppy:transition-all"
            data-state={ctx.status}
            onClick={() => ctx.uppy?.cancelAll()}
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  )
}
