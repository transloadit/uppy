import type { Body, Meta, UnknownPlugin } from '@uppy/core'

// A reinstall during processing inherits the original setting.
const pending = new WeakMap<
  object,
  { previous: boolean | undefined; cancel: () => void }
>()

export default function waitForEncoding<M extends Meta, B extends Body>(
  uploader: UnknownPlugin<M, B>,
): ((removingUploader?: boolean) => void) | undefined {
  const deferred = pending.get(uploader)
  const previous = deferred ? deferred.previous : uploader.opts.waitForEncoding
  deferred?.cancel()
  if (previous) return undefined

  const { uppy, setOptions } = uploader
  const ownMethod = Object.hasOwn(uploader, 'setOptions')
  let owned = true

  // The merged options cannot tell an explicit `true` from our own. Observe
  // the patch only until the app sets this option or we restore it.
  function observeOptions(
    this: typeof uploader,
    options: Parameters<typeof setOptions>[0],
  ) {
    if ('waitForEncoding' in options) cancel()
    setOptions.call(this, options)
  }

  function cancel() {
    if (!owned) return
    owned = false
    pending.delete(uploader)
    uppy.off('state-update', restoreIfIdle)
    uppy.off('plugin-remove', onRemove)
    if (uploader.setOptions !== observeOptions) return
    if (ownMethod) uploader.setOptions = setOptions
    else Reflect.deleteProperty(uploader, 'setOptions')
  }

  function onRemove(plugin: UnknownPlugin<M, B>) {
    if (plugin.id !== uploader.id) return
    cancel()
    if (uploader.opts.waitForEncoding === true) {
      uploader.opts = { ...uploader.opts, waitForEncoding: previous }
    }
  }

  function restoreIfIdle() {
    if (!owned || Object.keys(uppy.getState().currentUploads).length) return
    cancel()
    if (uploader.opts.waitForEncoding === true) {
      if (uppy.getPlugin(uploader.id) === uploader) {
        uploader.setOptions({ waitForEncoding: previous })
      } else {
        uploader.opts = { ...uploader.opts, waitForEncoding: previous }
      }
    }
  }

  uploader.setOptions = observeOptions
  if (!deferred) setOptions.call(uploader, { waitForEncoding: true })

  return (removingUploader = false) => {
    if (removingUploader || uppy.getPlugin(uploader.id) !== uploader) {
      cancel()
      if (uploader.opts.waitForEncoding === true) {
        uploader.opts = { ...uploader.opts, waitForEncoding: previous }
      }
      return
    }
    restoreIfIdle()
    if (!owned) return
    // Transloadit reads waitForEncoding again after the transfer. Cancellation
    // also clears currentUploads, without necessarily emitting complete.
    pending.set(uploader, { previous, cancel })
    uppy.on('state-update', restoreIfIdle)
    uppy.on('plugin-remove', onRemove)
  }
}
