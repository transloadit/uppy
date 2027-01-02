import type { DefinePluginOpts, State, UIPluginOptions, Uppy } from '@uppy/core'
import type { Body, LocalUppyFile, Meta, UppyFile } from '@uppy/core/utils'

import { UIPlugin } from '@uppy/core'
import {
  dataURItoBlob,
  isObjectURL,
  isPreviewSupported,
  toError,
} from '@uppy/core/utils'

import packageJson from '../package.json' with { type: 'json' }
import locale from './locale.js'

declare module '@uppy/core' {
  export interface UppyEventMap<M extends Meta, B extends Body> {
    'thumbnail:all-generated': () => void
    'thumbnail:generated': (file: UppyFile<M, B>, preview: string) => void
    'thumbnail:error': (file: UppyFile<M, B>, error: Error) => void
    'thumbnail:request': (file: UppyFile<M, B>) => void
    'thumbnail:cancel': (file: UppyFile<M, B>) => void
  }
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    ThumbnailGenerator: ThumbnailGenerator<M, B>
  }
}

/**
 * Save a <canvas> element's content to a Blob object.
 *
 */
function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | File> {
  try {
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1)
  } catch (err) {
    if (
      typeof err === 'object' &&
      err != null &&
      'code' in err &&
      err.code === 18
    ) {
      return Promise.reject(
        new Error('cannot read image, probably an svg with external resources'),
      )
    }
  }

  if (canvas.toBlob) {
    return new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, type, quality)
    }).then((blob) => {
      if (blob === null) {
        throw new Error(
          'cannot read image, probably an svg with external resources',
        )
      }
      return blob
    })
  }
  return Promise.resolve()
    .then(() => {
      return dataURItoBlob(canvas.toDataURL(type, quality), {})
    })
    .then((blob) => {
      if (blob === null) {
        throw new Error('could not extract blob, probably an old browser')
      }
      return blob
    })
}

/**
 * Make sure the image doesn’t exceed browser/device canvas limits.
 * For ios with 256 RAM and ie
 */
function protect(
  image: HTMLCanvasElement | HTMLImageElement,
): HTMLCanvasElement | HTMLImageElement {
  // https://stackoverflow.com/questions/6081483/maximum-size-of-a-canvas-element

  const ratio = image.width / image.height

  const maxSquare = 5000000 // ios max canvas square
  const maxSize = 4096 // ie max canvas dimensions

  let maxW = Math.floor(Math.sqrt(maxSquare * ratio))
  let maxH = Math.floor(maxSquare / Math.sqrt(maxSquare * ratio))
  if (maxW > maxSize) {
    maxW = maxSize
    maxH = Math.round(maxW / ratio)
  }
  if (maxH > maxSize) {
    maxH = maxSize
    maxW = Math.round(ratio * maxH)
  }
  if (image.width > maxW) {
    const canvas = document.createElement('canvas')
    canvas.width = maxW
    canvas.height = maxH
    canvas.getContext('2d')!.drawImage(image, 0, 0, maxW, maxH)
    return canvas
  }

  return image
}

export interface ThumbnailGeneratorOptions extends UIPluginOptions {
  thumbnailWidth?: number | null
  thumbnailHeight?: number | null
  thumbnailType?: string
  waitForThumbnailsBeforeUpload?: boolean
  lazy?: boolean
}

const defaultOptions = {
  thumbnailWidth: null,
  thumbnailHeight: null,
  thumbnailType: 'image/jpeg',
  waitForThumbnailsBeforeUpload: false,
  lazy: false,
}

type Opts = DefinePluginOpts<
  ThumbnailGeneratorOptions,
  keyof typeof defaultOptions
>

/**
 * The Thumbnail Generator plugin
 */

export default class ThumbnailGenerator<
  M extends Meta,
  B extends Body,
> extends UIPlugin<Opts, M, B> {
  static VERSION = packageJson.version

  queue: string[]

  queueProcessing: boolean

  #activeRequests = new Map<string, symbol>()

  defaultThumbnailDimension: number

  thumbnailType: string

  constructor(uppy: Uppy<M, B>, opts?: ThumbnailGeneratorOptions) {
    super(uppy, { ...defaultOptions, ...opts })
    this.type = 'modifier'
    this.id = this.opts.id || 'ThumbnailGenerator'
    this.title = 'Thumbnail Generator'
    this.queue = []
    this.queueProcessing = false
    this.defaultThumbnailDimension = 200
    this.thumbnailType = this.opts.thumbnailType

    this.defaultLocale = locale

    this.i18nInit()

    if (this.opts.lazy && this.opts.waitForThumbnailsBeforeUpload) {
      throw new Error(
        'ThumbnailGenerator: The `lazy` and `waitForThumbnailsBeforeUpload` options are mutually exclusive. Please ensure at most one of them is set to `true`.',
      )
    }
  }

  createThumbnail(
    file: LocalUppyFile<M, B>,
    targetWidth: number | null,
    targetHeight: number | null,
  ): Promise<string> {
    if (file.data == null) throw new Error('File data is empty')
    const originalUrl = URL.createObjectURL(file.data)

    const onload = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.src = originalUrl
      image.addEventListener('load', () => {
        URL.revokeObjectURL(originalUrl)
        resolve(image)
      })
      image.addEventListener('error', (event) => {
        URL.revokeObjectURL(originalUrl)
        reject(event.error || new Error('Could not create thumbnail'))
      })
    })

    // Browsers apply the EXIF orientation themselves, both to the image's
    // dimensions and when drawing it to a canvas, so no rotation is needed here.
    return onload
      .then((image) => {
        const dimensions = this.getProportionalDimensions(
          image,
          targetWidth,
          targetHeight,
        )
        const resizedImage = this.resizeImage(
          image,
          dimensions.width,
          dimensions.height,
        )
        return canvasToBlob(resizedImage, this.thumbnailType, 80)
      })
      .then((blob) => {
        return URL.createObjectURL(blob)
      })
  }

  /**
   * Get the new calculated dimensions for the given image and a target width
   * or height. If both width and height are given, only width is taken into
   * account. If neither width nor height are given, the default dimension
   * is used.
   *
   * The fourth parameter is ignored and only kept so existing callers still
   * type-check: `img` already has the dimensions the browser displays.
   */
  getProportionalDimensions(
    img: HTMLImageElement,
    width: number | null,
    height: number | null,
    _deg?: number,
  ): { width: number; height: number } {
    const aspect = img.width / img.height

    if (width != null) {
      let targetWidth = width
      // Thumbnail shouldn’t be enlarged / upscaled, only reduced.
      // If img is already smaller than width/height, leave it as is.
      if (img.width < width) targetWidth = img.width

      return {
        width: targetWidth,
        height: Math.round(targetWidth / aspect),
      }
    }

    if (height != null) {
      let targetHeight = height
      if (img.height < height) targetHeight = img.height
      return {
        width: Math.round(targetHeight * aspect),
        height: targetHeight,
      }
    }

    return {
      width: this.defaultThumbnailDimension,
      height: Math.round(this.defaultThumbnailDimension / aspect),
    }
  }

  /**
   * Resize an image to the target `width` and `height`.
   *
   * Returns a Canvas with the resized image on it.
   */
  resizeImage(
    image: HTMLCanvasElement | HTMLImageElement,
    targetWidth: number,
    targetHeight: number,
  ): HTMLCanvasElement {
    // Resizing in steps refactored to use a solution from
    // https://blog.uploadcare.com/image-resize-in-browsers-is-broken-e38eed08df01

    let img = protect(image)

    let steps = Math.ceil(Math.log2(img.width / targetWidth))
    if (steps < 1) {
      steps = 1
    }
    let sW = targetWidth * 2 ** (steps - 1)
    let sH = targetHeight * 2 ** (steps - 1)
    const x = 2

    // `do…while` so this always returns a canvas, never the original <img>,
    // even when `steps` is NaN (an image with zero width).
    let canvas: HTMLCanvasElement
    do {
      canvas = document.createElement('canvas')
      canvas.width = sW
      canvas.height = sH
      canvas.getContext('2d')!.drawImage(img, 0, 0, sW, sH)
      img = canvas

      sW = Math.round(sW / x)
      sH = Math.round(sH / x)
    } while (--steps > 0)

    return canvas
  }

  /**
   * Set the preview URL for a file.
   */
  setPreviewURL(fileID: string, preview: string): void {
    this.uppy.setFileState(fileID, { preview })
  }

  addToQueue(fileID: string): void {
    if (this.queue.includes(fileID)) {
      return
    }
    this.queue.push(fileID)
    if (this.queueProcessing === false) {
      this.processQueue()
    }
  }

  async processQueue(): Promise<void> {
    this.queueProcessing = true
    while (this.queue.length > 0) {
      const current = this.uppy.getFile(this.queue.shift() as string)
      // `uppy.clear()` drops files without a `file-removed` event, so they
      // can still be queued.
      if (!current) continue
      // requestThumbnail handles its own errors. This only catches a throwing
      // `thumbnail:error` listener, so the queue still finishes.
      await this.requestThumbnail(current).catch((err) => {
        this.uppy.log(err, 'error')
      })
    }
    this.queueProcessing = false
    this.uppy.log('[ThumbnailGenerator] Emptied thumbnail queue')
    this.uppy.emit('thumbnail:all-generated')
  }

  async requestThumbnail(file: UppyFile<M, B>): Promise<void> {
    if (isPreviewSupported(file.type) && !file.isRemote) {
      const token = Symbol('thumbnail-request')
      this.#activeRequests.set(file.id, token)
      const isStale = () =>
        this.#activeRequests.get(file.id) !== token ||
        this.uppy.getFile(file.id)?.data !== file.data

      try {
        const preview = await this.createThumbnail(
          file,
          this.opts.thumbnailWidth,
          this.opts.thumbnailHeight,
        )
        // The file was removed, cleared, re-added, superseded by a newer
        // thumbnail request, or its data changed while generating.
        if (isStale()) {
          if (isObjectURL(preview)) URL.revokeObjectURL(preview)
          return
        }
        this.setPreviewURL(file.id, preview)
        this.uppy.log(`[ThumbnailGenerator] Generated thumbnail for ${file.id}`)
        this.uppy.emit(
          'thumbnail:generated',
          this.uppy.getFile(file.id),
          preview,
        )
      } catch (err) {
        if (isStale()) return
        this.uppy.log(
          `[ThumbnailGenerator] Failed thumbnail for ${file.id}:`,
          'warning',
        )
        this.uppy.log(err, 'warning')
        this.uppy.emit(
          'thumbnail:error',
          this.uppy.getFile(file.id),
          toError(err),
        )
      } finally {
        if (this.#activeRequests.get(file.id) === token) {
          this.#activeRequests.delete(file.id)
        }
      }
    }
  }

  onFileAdded = (file: UppyFile<M, B>): void => {
    if (
      !file.preview &&
      file.data &&
      isPreviewSupported(file.type) &&
      !file.isRemote
    ) {
      this.addToQueue(file.id)
    }
  }

  /**
   * Cancel a lazy request for a thumbnail if the thumbnail has not yet been generated.
   */
  onCancelRequest = (file: UppyFile<M, B>): void => {
    const index = this.queue.indexOf(file.id)
    if (index !== -1) {
      this.queue.splice(index, 1)
    }
  }

  /**
   * Clean up the thumbnail for a file. Cancel lazy requests and free the thumbnail URL.
   */
  onFileRemoved = (file: UppyFile<M, B>): void => {
    this.#activeRequests.delete(file.id)
    const index = this.queue.indexOf(file.id)
    if (index !== -1) {
      this.queue.splice(index, 1)
    }

    // Clean up object URLs.
    if (file.preview && isObjectURL(file.preview)) {
      URL.revokeObjectURL(file.preview)
    }
  }

  onStateUpdate = (prevState: State<M, B>, nextState: State<M, B>): void => {
    if (
      prevState.files === nextState.files ||
      this.#activeRequests.size === 0
    ) {
      return
    }
    for (const id of this.#activeRequests.keys()) {
      if (!nextState.files[id]) {
        this.#activeRequests.delete(id)
      }
    }
  }

  onRestored = (): void => {
    for (const file of this.uppy.getFiles()) {
      if (!file.isRestored) {
        continue
      }

      if (file.isRemote) {
        continue
      }

      // Only add blob URLs; they are likely invalid after being restored.
      if (!file.preview || isObjectURL(file.preview)) {
        this.addToQueue(file.id)
      }
    }
  }

  onAllFilesRemoved = (): void => {
    this.queue = []
  }

  waitUntilAllProcessed = (fileIDs: string[]): Promise<void> => {
    for (const fileID of fileIDs) {
      const file = this.uppy.getFile(fileID)
      this.uppy.emit('preprocess-progress', file, {
        mode: 'indeterminate',
        message: this.i18n('generatingThumbnails'),
      })
    }

    const emitPreprocessCompleteForAll = () => {
      for (const fileID of fileIDs) {
        const file = this.uppy.getFile(fileID)
        this.uppy.emit('preprocess-complete', file)
      }
    }

    return new Promise((resolve) => {
      if (this.queueProcessing) {
        this.uppy.once('thumbnail:all-generated', () => {
          emitPreprocessCompleteForAll()
          resolve()
        })
      } else {
        emitPreprocessCompleteForAll()
        resolve()
      }
    })
  }

  override install(): void {
    this.uppy.on('file-removed', this.onFileRemoved)
    this.uppy.on('cancel-all', this.onAllFilesRemoved)
    this.uppy.on('state-update', this.onStateUpdate)

    if (this.opts.lazy) {
      this.uppy.on('thumbnail:request', this.onFileAdded)
      this.uppy.on('thumbnail:cancel', this.onCancelRequest)
    } else {
      this.uppy.on('thumbnail:request', this.onFileAdded)
      this.uppy.on('file-added', this.onFileAdded)
      this.uppy.on('restored', this.onRestored)
    }

    if (this.opts.waitForThumbnailsBeforeUpload) {
      this.uppy.addPreProcessor(this.waitUntilAllProcessed)
    }
  }

  override uninstall(): void {
    this.uppy.off('file-removed', this.onFileRemoved)
    this.uppy.off('cancel-all', this.onAllFilesRemoved)
    this.uppy.off('state-update', this.onStateUpdate)
    this.#activeRequests.clear()

    if (this.opts.lazy) {
      this.uppy.off('thumbnail:request', this.onFileAdded)
      this.uppy.off('thumbnail:cancel', this.onCancelRequest)
    } else {
      this.uppy.off('thumbnail:request', this.onFileAdded)
      this.uppy.off('file-added', this.onFileAdded)
      this.uppy.off('restored', this.onRestored)
    }

    if (this.opts.waitForThumbnailsBeforeUpload) {
      this.uppy.removePreProcessor(this.waitUntilAllProcessed)
    }
  }
}

declare module '@uppy/core' {
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    ThumbnailGenerator: ThumbnailGenerator<M, B>
  }
}
