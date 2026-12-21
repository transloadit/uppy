import type { _UppyEventMap, Uppy, UppyEventMap } from './Uppy.js'
import type { Body, Meta, UppyFile } from './utils/index.js'

/**
 * Create a wrapper around an event emitter with a `remove` method to remove
 * all events that were added using the wrapped emitter.
 */
export default class EventManager<M extends Meta, B extends Body> {
  #uppy: Uppy<M, B>

  #events: Array<[keyof UppyEventMap<M, B>, (...args: any[]) => void]> = []

  /** Aborted by `remove()`, to remove the listeners added to file signals. */
  #removeController = new AbortController()

  constructor(uppy: Uppy<M, B>) {
    this.#uppy = uppy
  }

  on<K extends keyof _UppyEventMap<M, B>>(
    event: K,
    fn: _UppyEventMap<M, B>[K],
  ): Uppy<M, B>

  on<K extends keyof UppyEventMap<M, B>>(
    event: K,
    fn: UppyEventMap<M, B>[K],
  ): Uppy<M, B> {
    this.#events.push([event, fn])
    return this.#uppy.on(event as keyof _UppyEventMap<M, B>, fn)
  }

  remove(): void {
    for (const [event, fn] of this.#events.splice(0)) {
      this.#uppy.off(event, fn)
    }
    this.#removeController.abort()
    this.#removeController = new AbortController()
  }

  #off(event: keyof UppyEventMap<M, B>, fn: (...args: any[]) => void): void {
    const index = this.#events.findIndex(([e, f]) => e === event && f === fn)
    if (index !== -1) this.#events.splice(index, 1)
    this.#uppy.off(event, fn)
  }

  /**
   * Call `fn` once the file is removed (see `uppy.getFileSignal()`), unless `remove()` is called first.
   */
  #onceFileRemoved(fileID: UppyFile<M, B>['id'], fn: () => void): void {
    this.#uppy.getFileSignal(fileID).addEventListener('abort', fn, {
      once: true,
      signal: this.#removeController.signal,
    })
  }

  /**
   * Like `on()`, for a listener that is about one file: it is only added if the file is in state, and it is removed
   * as soon as the file is removed. So the listener never runs for a removed file, nor for a new file that was added
   * with the same ID.
   */
  #onWhileFileExists<K extends keyof _UppyEventMap<M, B>>(
    fileID: UppyFile<M, B>['id'],
    event: K,
    fn: _UppyEventMap<M, B>[K],
  ): void {
    if (this.#uppy.getFileSignal(fileID).aborted) return
    this.on(event, fn)
    this.#onceFileRemoved(fileID, () => this.#off(event, fn))
  }

  onFilePause(
    fileID: UppyFile<M, B>['id'],
    cb: (isPaused: boolean) => void,
  ): void {
    this.#onWhileFileExists(fileID, 'upload-pause', (file, isPaused) => {
      if (fileID === file?.id) {
        cb(isPaused)
      }
    })
  }

  onFileRemove(
    fileID: UppyFile<M, B>['id'],
    cb: (isPaused: UppyFile<M, B>['id']) => void,
  ): void {
    this.#onceFileRemoved(fileID, () => cb(fileID))
  }

  onPause(fileID: UppyFile<M, B>['id'], cb: (isPaused: boolean) => void): void {
    this.#onWhileFileExists(fileID, 'upload-pause', (file, isPaused) => {
      if (fileID === file?.id) {
        // const isPaused = this.#uppy.pauseResume(fileID)
        cb(isPaused)
      }
    })
  }

  onRetry(fileID: UppyFile<M, B>['id'], cb: () => void): void {
    this.#onWhileFileExists(fileID, 'upload-retry', (file) => {
      if (fileID === file?.id) {
        cb()
      }
    })
  }

  onRetryAll(fileID: UppyFile<M, B>['id'], cb: () => void): void {
    this.#onWhileFileExists(fileID, 'retry-all', () => cb())
  }

  onPauseAll(fileID: UppyFile<M, B>['id'], cb: () => void): void {
    this.#onWhileFileExists(fileID, 'pause-all', () => cb())
  }

  onCancelAll(
    fileID: UppyFile<M, B>['id'],
    eventHandler: UppyEventMap<M, B>['cancel-all'],
  ): void {
    this.#onWhileFileExists(fileID, 'cancel-all', eventHandler)
  }

  onResumeAll(fileID: UppyFile<M, B>['id'], cb: () => void): void {
    this.#onWhileFileExists(fileID, 'resume-all', () => cb())
  }
}
