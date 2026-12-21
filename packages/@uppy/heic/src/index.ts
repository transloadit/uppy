import type { DefinePluginOpts, PluginOpts, State, Uppy } from '@uppy/core'
import type {
  Body,
  Meta,
  TaskQueueAbortablePromise,
  UppyFile,
} from '@uppy/core/utils'

import type { HeicDecoder, HeicDecoderContext } from './convertToJpeg.js'

import { BasePlugin } from '@uppy/core'
import { TaskQueue, toError } from '@uppy/core/utils'

import packageJson from '../package.json' with { type: 'json' }
import convertToJpeg from './convertToJpeg.js'
import locale from './locale.js'

export type { HeicDecoder, HeicDecoderContext }

export interface HeicOptions extends PluginOpts {
  /**
   * JPEG output quality from `0` to `1`. Defaults to `0.85`.
   */
  quality?: number
  /**
   * Maximum output width in pixels. Defaults to `4096`. Pass `Infinity` to disable.
   */
  maxWidth?: number
  /**
   * Maximum output height in pixels. Defaults to `4096`. Pass `Infinity` to disable.
   */
  maxHeight?: number
  /**
   * Maximum output canvas pixel area (`width * height`) used to stay within
   * mobile canvas limits. Defaults to `16_000_000` (16 MP). Pass `Infinity` to
   * disable.
   */
  maxPixels?: number
  /**
   * Maximum time in milliseconds to wait for a fallback decoder before aborting
   * it and releasing the conversion queue. Defaults to `30_000` (30 seconds).
   */
  timeout?: number
  /**
   * Fallback decoder invoked when native browser image decoding fails (for
   * example in Chrome and Firefox). Import `heicToDecoder` from
   * `@uppy/heic/heic-to` (requires the optional `heic-to` peer dependency) or
   * provide your own decoder returning a `Blob` or `ImageBitmap`.
   */
  decoder?: HeicDecoder
}

declare module '@uppy/core' {
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    Heic: Heic<M, B>
  }
  export interface UppyEventMap<M extends Meta, B extends Body> {
    'thumbnail:request': (file: UppyFile<M, B>) => void
  }
}

const defaultOptions = {
  quality: 0.85,
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 16_000_000,
  timeout: 30_000,
} satisfies Partial<HeicOptions>

type Opts = DefinePluginOpts<HeicOptions, keyof typeof defaultOptions>

const HEIC_STILL_MIME = /^image\/(x-)?hei[cf]$/i
const HEIC_SEQUENCE_MIME = /^image\/(x-)?hei[cf]-sequence$/i
const HEIC_EXTENSION = /^(hei[cf]|hif)$/i
const TRAILING_HEIC_EXT = /\.(hei[cf]|hif)$/i
const TRAILING_JPEG_EXT = /\.jpe?g$/i

function normalizeMime(mime: string | undefined): string {
  return (mime ?? '').split(';', 1)[0]!.trim().toLowerCase()
}

function getExtensionFromName(name: string | undefined): string {
  if (!name) return ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

type HeicKind = 'none' | 'still' | 'sequence'

function classifyMimeAndExt(mime: string, ext: string): HeicKind {
  if (HEIC_SEQUENCE_MIME.test(mime)) return 'sequence'
  if (HEIC_STILL_MIME.test(mime)) return 'still'
  if (
    (mime === '' || mime === 'application/octet-stream') &&
    HEIC_EXTENSION.test(ext)
  ) {
    return 'still'
  }
  return 'none'
}

function classifyBlob(data: unknown): HeicKind {
  if (!(data instanceof Blob)) return 'none'
  const blobMime = normalizeMime(data.type)
  const blobExt = data instanceof File ? getExtensionFromName(data.name) : ''
  return classifyMimeAndExt(blobMime, blobExt)
}

function classifyHeic<M extends Meta, B extends Body>(
  file: UppyFile<M, B>,
): HeicKind {
  if (file.isRemote || file.isGhost || file.progress.uploadComplete) {
    return 'none'
  }

  // Always inspect the underlying File/Blob first, even if `uploadStarted` was
  // restored by Golden Retriever: when a ghost is reselected with the original
  // HEIC File, Core keeps persisted `image/jpeg` metadata and `progress`, so
  // ignoring `file.data` would upload raw HEIC bytes labeled as JPEG.
  const fromBlob = classifyBlob(file.data)
  if (fromBlob !== 'none') return fromBlob

  if (file.progress.uploadStarted) return 'none'

  const fileMime = normalizeMime(file.type)
  const fileExt = (file.extension || getExtensionFromName(file.name))
    .trim()
    .toLowerCase()
  return classifyMimeAndExt(fileMime, fileExt)
}

function toJpegName(name: string | undefined): string {
  if (!name) return 'image.jpg'
  if (TRAILING_HEIC_EXT.test(name)) {
    const replaced = name.replace(TRAILING_HEIC_EXT, '.jpg')
    return replaced === '.jpg' ? 'image.jpg' : replaced
  }
  if (TRAILING_JPEG_EXT.test(name)) {
    return name.replace(TRAILING_JPEG_EXT, '.jpg')
  }
  return `${name}.jpg`
}

interface PendingJob {
  job: TaskQueueAbortablePromise<void>
  source: Blob
}

export default class Heic<M extends Meta, B extends Body> extends BasePlugin<
  Opts,
  M,
  B
> {
  static VERSION = packageJson.version

  #queue = new TaskQueue({ concurrency: 1 })
  #jobs = new Map<string, PendingJob>()
  #failedMessages = new Map<string, string>()
  #failedBlobs = new WeakMap<Blob, Error>()
  #failedByUpload = new Map<string, string[]>()

  constructor(uppy: Uppy<M, B>, opts?: HeicOptions) {
    super(uppy, { ...defaultOptions, ...opts })
    this.id = this.opts.id || 'Heic'
    this.type = 'modifier'
    this.defaultLocale = locale
    this.i18nInit()
  }

  #convertOptions() {
    return {
      quality: Math.min(1, Math.max(0, this.opts.quality)),
      maxWidth: this.opts.maxWidth,
      maxHeight: this.opts.maxHeight,
      maxPixels: this.opts.maxPixels,
      timeout: this.opts.timeout,
      decoder: this.opts.decoder,
    }
  }

  #start = (file: UppyFile<M, B>, { forceRetry = false } = {}) => {
    if (classifyHeic(file) !== 'still' || !(file.data instanceof Blob)) {
      return undefined
    }
    const source = file.data
    if (forceRetry) {
      this.#failedBlobs.delete(source)
    } else {
      const priorError = this.#failedBlobs.get(source)
      if (priorError) {
        return Promise.reject(priorError)
      }
    }

    const pending = this.#jobs.get(file.id)
    if (pending) {
      if (pending.source === source) return pending.job
      pending.job.abort()
      this.#jobs.delete(file.id)
    }

    const job = this.#queue.add(async (signal) => {
      // File may have been cleared or replaced while waiting in the queue.
      if (this.uppy.getFile(file.id)?.data !== source) return

      let jpeg: Blob
      try {
        jpeg = await convertToJpeg(source, signal, this.#convertOptions())
      } catch (cause) {
        signal.throwIfAborted()
        if (this.uppy.getFile(file.id)?.data !== source) return
        const message = this.i18n('heicConversionFailed', { file: file.name })
        const error = new Error(message, { cause })
        this.#failedBlobs.set(source, error)
        // Inform on eager background failures only; `#prepare` reports upload
        // failures via `upload-error`.
        if (Object.keys(this.uppy.getState().currentUploads).length === 0) {
          this.uppy.info(message, 'error')
        }
        throw error
      }
      signal.throwIfAborted()

      const current = this.uppy.getFile(file.id)
      if (
        !current ||
        current.data !== source ||
        classifyHeic(current) !== 'still'
      ) {
        return
      }

      const name = toJpegName(current.name)
      const metaName =
        typeof current.meta.name === 'string'
          ? toJpegName(current.meta.name)
          : name
      const relativePath =
        typeof current.meta.relativePath === 'string'
          ? current.meta.relativePath.replace(/[^/]+$/, toJpegName)
          : undefined

      if (current.preview?.startsWith('blob:')) {
        URL.revokeObjectURL(current.preview)
      }

      const convertedFile = new File([jpeg], name, {
        type: jpeg.type,
        lastModified: source instanceof File ? source.lastModified : Date.now(),
      })

      // Remove this job before `setFileState` emits synchronous `state-update`,
      // otherwise `#onStateUpdate` sees `data !== source` and aborts our own
      // signal after conversion succeeded.
      const entry = this.#jobs.get(file.id)
      if (entry?.job === job) this.#jobs.delete(file.id)
      this.#failedMessages.delete(file.id)
      this.#failedBlobs.delete(source)

      this.uppy.setFileState(file.id, {
        data: convertedFile,
        name,
        type: jpeg.type,
        size: jpeg.size,
        extension: 'jpg',
        ...(current.preview ? { preview: '' } : {}),
        progress: {
          ...current.progress,
          uploadStarted: null,
          bytesUploaded: false,
          uploadComplete: false,
          bytesTotal: jpeg.size,
        },
        meta: {
          ...current.meta,
          name: metaName,
          type: jpeg.type,
          ...(relativePath && { relativePath }),
        },
      })

      const updated = this.uppy.getFile(file.id)
      if (updated) {
        this.uppy.emit('thumbnail:request', updated)
      }
    })

    this.#jobs.set(file.id, { job, source })
    const forget = () => {
      const entry = this.#jobs.get(file.id)
      if (entry?.job === job) this.#jobs.delete(file.id)
    }
    // Selection starts work even when no upload is waiting for its result yet.
    job.then(forget, forget)
    return job
  }

  #scan = () => {
    for (const file of this.uppy.getFiles()) this.#start(file)
  }

  #onFileAdded = (file: UppyFile<M, B>) => {
    this.#start(file)
  }

  #onRetryAll = (files: UppyFile<M, B>[]) => {
    for (const file of files) {
      if (file.data instanceof Blob) this.#failedBlobs.delete(file.data)
    }
  }

  #onUploadRetry = (file: UppyFile<M, B>) => {
    if (file.data instanceof Blob) this.#failedBlobs.delete(file.data)
  }

  #remove = (file: UppyFile<M, B>) => {
    const entry = this.#jobs.get(file.id)
    if (entry) {
      entry.job.abort()
      this.#jobs.delete(file.id)
    }
    const ownError = this.#failedMessages.get(file.id)
    if (ownError !== undefined) {
      this.#failedMessages.delete(file.id)
      const hasOtherErrors = this.uppy
        .getFiles()
        .some((remaining) => Boolean(remaining.error))
      const stateError = this.uppy.getState().error
      if (!hasOtherErrors && stateError && stateError.includes(ownError)) {
        this.uppy.setState({ error: null })
      }
    }
  }

  #onStateUpdate = (prevState: State<M, B>, nextState: State<M, B>): void => {
    if (prevState.files === nextState.files) return

    // Abort jobs for files dropped by `uppy.clear()` / `cancelAll()` or whose
    // underlying Blob was replaced.
    for (const [id, entry] of this.#jobs) {
      const nextFile = nextState.files[id]
      if (!nextFile || nextFile.data !== entry.source) {
        entry.job.abort()
        this.#jobs.delete(id)
      }
    }

    if (Object.keys(nextState.files).length === 0) {
      this.#failedMessages.clear()
      return
    }

    // Golden Retriever ghost recovery replaces `data` and flips `isGhost` to
    // `false` without emitting `file-added`. If the reselected file is raw
    // HEIC, invalidate any persisted upload-progress resume state and convert
    // immediately so raw HEIC bytes cannot resume an in-progress JPEG upload.
    for (const [id, nextFile] of Object.entries(nextState.files)) {
      const prevFile = prevState.files[id]
      if (prevFile?.isGhost && !nextFile.isGhost) {
        if (classifyBlob(nextFile.data) !== 'none') {
          if (nextFile.progress.uploadStarted) {
            this.uppy.setFileState(id, {
              progress: {
                ...nextFile.progress,
                uploadStarted: null,
                bytesUploaded: false,
                uploadComplete: false,
              },
            })
          }
          const refreshed = this.uppy.getFile(id)
          if (refreshed) this.#start(refreshed)
        }
      }
    }
  }

  #prepare = async (ids: string[], uploadID: string) => {
    const candidates = this.uppy
      .getFilesByIds(ids)
      .map((file) => ({ file, kind: classifyHeic(file) }))
      .filter((entry) => entry.kind !== 'none')

    if (candidates.length === 0) return

    const sequenceErrors = new Map<string, Error>()
    const stillFiles: UppyFile<M, B>[] = []

    for (const { file, kind } of candidates) {
      if (kind === 'sequence') {
        const message = this.i18n('heicSequenceUnsupported', {
          file: file.name,
        })
        sequenceErrors.set(file.id, new Error(message))
      } else {
        stillFiles.push(file)
      }
    }

    const stillResults = await Promise.allSettled(
      stillFiles.map((file) => {
        const live = this.uppy.getFile(file.id)
        if (!live) return undefined
        this.uppy.emit('preprocess-progress', live, {
          mode: 'indeterminate',
          message: this.i18n('convertingHeic'),
        })
        return this.uppy.getPlugin(this.id) === this
          ? this.#start(live)
          : undefined
      }),
    )

    for (const file of stillFiles) {
      const current = this.uppy.getFile(file.id)
      if (current?.progress.preprocess) {
        this.uppy.emit('preprocess-complete', current)
      }
    }

    // If the plugin was uninstalled while waiting, reject the upload so no
    // unconverted HEIC reaches an uploader.
    if (this.uppy.getPlugin(this.id) !== this) {
      const currentUpload = this.uppy.getState().currentUploads[uploadID]
      const stillUnconverted = (currentUpload?.fileIDs ?? [])
        .map((id) => this.uppy.getFile(id))
        .find((file) => file && classifyHeic(file) !== 'none')
      if (stillUnconverted) {
        throw new Error(
          this.i18n('heicConversionFailed', { file: stillUnconverted.name }),
        )
      }
      return
    }

    const snapshot = this.uppy.getState().currentUploads[uploadID]
    if (!snapshot) return

    const failedIDs: string[] = []

    for (const id of snapshot.fileIDs) {
      const file = this.uppy.getFile(id)
      if (!file) continue
      const kind = classifyHeic(file)
      if (kind === 'none') continue

      let err = sequenceErrors.get(id)
      if (!err) {
        const idx = stillFiles.findIndex((candidate) => candidate.id === id)
        const settled = idx !== -1 ? stillResults[idx] : undefined
        const cause =
          settled?.status === 'rejected' ? settled.reason : undefined
        err = new Error(
          this.i18n('heicConversionFailed', { file: file.name }),
          { cause },
        )
      }

      failedIDs.push(id)
      this.#failedMessages.set(id, err.message)
      this.uppy.emit('upload-error', file, toError(err))
    }

    if (failedIDs.length === 0) return

    // Re-read `currentUploads` AFTER `upload-error` listeners ran so any file
    // removed synchronously by an error listener is never resurrected.
    const { currentUploads } = this.uppy.getState()
    const freshUpload = currentUploads[uploadID]
    if (!freshUpload) return

    const failedSet = new Set(failedIDs)
    const remainingFileIDs = freshUpload.fileIDs.filter(
      (id) => !failedSet.has(id) && Boolean(this.uppy.getFile(id)),
    )

    // Exclude failed HEICs from uploaders while remembering them so
    // `#postProcess` restores still-present failed IDs before Core computes
    // `result.failed` for `complete` and `await uppy.upload()`.
    this.#failedByUpload.set(uploadID, failedIDs)

    this.uppy.setState({
      currentUploads: {
        ...currentUploads,
        [uploadID]: {
          ...freshUpload,
          fileIDs: remainingFileIDs,
        },
      },
    })
  }

  #postProcess = (_ids: string[], uploadID: string): Promise<void> => {
    const failedIDs = this.#failedByUpload.get(uploadID)
    if (!failedIDs) return Promise.resolve()
    this.#failedByUpload.delete(uploadID)

    const { currentUploads } = this.uppy.getState()
    const currentUpload = currentUploads[uploadID]
    if (!currentUpload) return Promise.resolve()

    const presentFailed = failedIDs.filter((id) => {
      const file = this.uppy.getFile(id)
      return Boolean(file?.error) && !currentUpload.fileIDs.includes(id)
    })
    if (presentFailed.length === 0) return Promise.resolve()

    this.uppy.setState({
      currentUploads: {
        ...currentUploads,
        [uploadID]: {
          ...currentUpload,
          fileIDs: [...currentUpload.fileIDs, ...presentFailed],
        },
      },
    })
    return Promise.resolve()
  }

  override install(): void {
    this.uppy.on('file-added', this.#onFileAdded)
    this.uppy.on('file-removed', this.#remove)
    this.uppy.on('restored', this.#scan)
    this.uppy.on('retry-all', this.#onRetryAll)
    this.uppy.on('upload-retry', this.#onUploadRetry)
    this.uppy.on('state-update', this.#onStateUpdate)
    this.uppy.addPreProcessor(this.#prepare)
    this.uppy.addPostProcessor(this.#postProcess)
    this.#scan()
  }

  override uninstall(): void {
    this.uppy.off('file-added', this.#onFileAdded)
    this.uppy.off('file-removed', this.#remove)
    this.uppy.off('restored', this.#scan)
    this.uppy.off('retry-all', this.#onRetryAll)
    this.uppy.off('upload-retry', this.#onUploadRetry)
    this.uppy.off('state-update', this.#onStateUpdate)
    this.uppy.removePreProcessor(this.#prepare)
    this.uppy.removePostProcessor(this.#postProcess)
    for (const entry of this.#jobs.values()) entry.job.abort()
    this.#jobs.clear()
    this.#failedMessages.clear()
    this.#failedByUpload.clear()
  }
}
