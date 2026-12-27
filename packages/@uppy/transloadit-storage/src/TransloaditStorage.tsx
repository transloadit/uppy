import type {
  Body,
  Meta,
  PluginOpts,
  UnknownPlugin,
  UploadResult,
  Uppy,
  UppyFile,
} from '@uppy/core'
import type {
  ProviderAction,
  ProviderToolbarAction,
} from '@uppy/core/provider-views'
import type { LocaleStrings } from '@uppy/core/utils'
import type { S3Options } from '@uppy/s3'

import type { StoreUploadsOptions } from './storeAssemblyOptions.js'

import { UserFacingApiError } from '@uppy/core'
import { getDroppedFiles } from '@uppy/core/utils'
import S3, { StorageIcon } from '@uppy/s3'

import packageJson from '../package.json' with { type: 'json' }
import locale from './locale.js'
import {
  assemblyOptionsForStorage,
  hasStoreAssemblyOptions,
  openFolderKey,
} from './storeAssemblyOptions.js'
import waitForEncoding from './waitForEncoding.js'

/**
 * @experimental `@uppy/transloadit-storage` is experimental: its options,
 * behaviour and Companion endpoints will change incompatibly, also in
 * minor releases.
 */
export type TransloaditStorageOptions<
  M extends Meta = Meta,
  B extends Body = Body,
> = Omit<S3Options<M, B>, 'locale'> & {
  /** This plugin's strings and the S3 plugin's it shows too. */
  locale?: {
    strings: LocaleStrings<typeof locale>['strings'] &
      NonNullable<S3Options['locale']>['strings']
  }
  /**
   * Returns a Smart CDN URL for a stored file (its key). Sign it on your
   * server — no credentials live in the browser. The "Copy Smart CDN URL"
   * action is only offered when this is set.
   */
  getSmartCdnUrl?: (key: string) => Promise<string>
  /** Server-authorized, version-pinned original URL with Content-Disposition: attachment. */
  getDownloadUrl?: (key: string) => Promise<string>
  /**
   * Store uploads in the folder that was open in this panel when they were
   * added (see `uploadFolderKey`), through an
   * `@uppy/transloadit` plugin installed on the same Uppy instance. You sign
   * the Assembly params (server-side, ideally); see `createStoreAssemblyOptions`
   * to wire it yourself instead. Configured at installation only.
   */
  storeUploads?: StoreUploadsOptions
  /**
   * After an upload without failures: clear the files, reopen this panel and
   * refresh the folder so the new files show up. Default: false.
   */
  reopenAfterUpload?: boolean
  /**
   * Takes over the toolbar's "Upload files" action, e.g. to open a full
   * Dashboard modal with remote sources. Receives the storage prefix of the
   * folder that is open; after uploading, call the plugin's
   * `refreshListing()` so the new files show up.
   */
  onUploadRequest?: (context: { prefix: string }) => void
}

/** The `@uppy/transloadit` plugin `storeUploads` configures. */
function getStoreUploader<M extends Meta, B extends Body>(
  uppy: Uppy<M, B>,
  { transloaditPluginId = 'Transloadit' }: StoreUploadsOptions,
) {
  const uploader = uppy.getPlugin(transloaditPluginId)
  if (!uploader) {
    throw new Error(
      `Install @uppy/transloadit with id "${transloaditPluginId}" before using storeUploads`,
    )
  }
  if (uploader.opts.assemblyOptions != null) {
    throw new Error(
      'storeUploads cannot replace existing assemblyOptions; compose your upload pipeline with createStoreAssemblyOptions instead',
    )
  }
  return uploader
}

/** Starts a browser download of `url` (an http(s) URL, or one relative to the page). */
function download(url: string, invalidUrlMessage: string): void {
  const { href, protocol } = new URL(url, window.location.href)
  // A user-facing error, so the Dashboard shows this message rather than a
  // generic "the action failed".
  if (protocol !== 'https:' && protocol !== 'http:')
    throw new UserFacingApiError(invalidUrlMessage)
  const link = document.createElement('a')
  link.href = href
  link.download = ''
  link.rel = 'noreferrer'
  link.hidden = true
  document.body.appendChild(link)
  link.click()
  link.remove()
}

/**
 * Transloadit Storage = the S3 provider plugin pointed at Transloadit's
 * S3-compatible endpoint, plus Transloadit-specific actions.
 *
 * @experimental `@uppy/transloadit-storage` is experimental: its options,
 * behaviour and Companion endpoints will change incompatibly, also in
 * minor releases.
 */
export default class TransloaditStorage<
  M extends Meta,
  B extends Body,
> extends S3<M, B> {
  static override VERSION = packageJson.version

  protected override get providerName(): string {
    return 'transloadit-storage'
  }

  declare opts: TransloaditStorageOptions<M, B>

  constructor(uppy: Uppy<M, B>, opts: TransloaditStorageOptions<M, B>) {
    // Fail before Uppy registers a half-installed provider with no view to tear down.
    if (opts.storeUploads) getStoreUploader(uppy, opts.storeUploads)
    // No Workspace or prefix option: which ones the session sees is
    // Companion's call (its configuration, or the grant).
    super(uppy, {
      ...opts,
      id: opts.id ?? 'TransloaditStorage',
      keepStateOnClose: opts.keepStateOnClose ?? true,
    })
    this.defaultLocale = {
      strings: { ...this.defaultLocale?.strings, ...locale.strings },
    }
    this.i18nInit()
    this.title = this.i18n('pluginNameTransloaditStorage')
    this.icon = () => <StorageIcon color="#0d8ceb" />
  }

  /**
   * With `storeUploads` or `createStoreAssemblyOptions`, files dropped on the
   * panel are stored in the open folder, which only a session that can write
   * may do. Otherwise they join the Dashboard's uploads, as with `@uppy/s3`.
   *
   * @experimental `@uppy/transloadit-storage` is experimental: its options,
   * behaviour and Companion endpoints will change incompatibly, also in
   * minor releases.
   */
  override get acceptsFileDrops(): boolean {
    return (
      this.opts.mode !== 'manager' &&
      (!this.#storesUploads || (this.canWrite && !this.#refusal()))
    )
  }

  /**
   * The folder the queued files were added in; see `uploadFolderKey`.
   * `undefined` for a queue added while the panel had no folder settled (not
   * connected yet, or listing one): the upload decides then. Only set once a
   * root is known, and cleared by `onSessionChanged()`, so it is always under
   * the current root.
   */
  #addedIn: string | undefined

  /** While this panel adds files: the folder that was open when the user asked. */
  #addingTo: string | undefined

  /** Bumped when the session ends or changes, so a drop read meanwhile is dropped. */
  #sessionChanges = 0

  protected override onSessionChanged(): void {
    super.onSessionChanged()
    this.#sessionChanges += 1
    // A folder captured in the old session (say, while Done listed) is not ours.
    this.#addingTo = undefined
    this.#addedIn = undefined
  }

  get #storesUploads(): boolean {
    return (
      this.#disconnectUploader != null ||
      hasStoreAssemblyOptions(this.uppy, this.id)
    )
  }

  get #uploadRoot(): string {
    const prefix = this.rootPrefix
    return prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix
  }

  get #openUploadFolder(): string {
    const open = openFolderKey(this)
    return open.startsWith(this.#uploadRoot) ? open : this.#uploadRoot
  }

  /**
   * The storage key prefix uploads are stored under: the folder that was open
   * when the first of the queued files was added, so navigating meanwhile (or
   * reopening the panel elsewhere) does not move them. With nothing queued,
   * the open folder.
   *
   * @experimental `@uppy/transloadit-storage` is experimental: its options,
   * behaviour and Companion endpoints will change incompatibly, also in
   * minor releases.
   */
  get uploadFolderKey(): string {
    const addedIn = this.#addedIn
    return addedIn !== undefined && this.#hasQueuedFiles()
      ? addedIn
      : this.#openUploadFolder
  }

  /** The folder to sign the queue's Assembly for; a queue without one takes the open folder. */
  reserveUploadFolder(): string {
    if (!this.#isBound()) {
      if (this.getPluginState().loading) {
        throw new UserFacingApiError(this.i18n('uploadFolderLoading'))
      }
      this.#addedIn = this.#openUploadFolder
    }
    return this.uploadFolderKey
  }

  /** Whether the queue (but the `excluded` files) has a folder, which files added now join. */
  #isBound(excluded?: ReadonlySet<string>): boolean {
    return this.#addedIn !== undefined && this.#hasQueuedFiles(excluded)
  }

  /** Failed processing and active retries still own their destination after transport completes. */
  #hasQueuedFiles(excludedIds?: ReadonlySet<string>): boolean {
    const activeFiles = new Set(
      Object.values(this.uppy.getState().currentUploads).flatMap(
        ({ fileIDs }) => fileIDs,
      ),
    )
    return this.uppy
      .getFiles()
      .some(
        (file) =>
          !excludedIds?.has(file.id) &&
          (!file.progress.uploadComplete ||
            file.error != null ||
            activeFiles.has(file.id)),
      )
  }

  /**
   * Why files added now would not be stored in the folder the panel shows:
   * the next folder is still listing (`currentFolderId` is still the
   * previous one), or files queued for another folder wait.
   */
  #refusal(): 'uploadFolderLoading' | 'uploadQueuedElsewhere' | undefined {
    if (this.getPluginState().loading) return 'uploadFolderLoading'
    if (this.uploadFolderKey !== openFolderKey(this))
      return 'uploadQueuedElsewhere'
    return undefined
  }

  /** For a user adding files to this panel: whether they may, telling them why not. */
  #canAddHere(): boolean {
    const refusal = this.#storesUploads ? this.#refusal() : undefined
    if (refusal) this.uppy.info(this.i18n(refusal), 'info', 5000)
    return refusal === undefined
  }

  /**
   * Runs `add`, which adds files from this panel: stored in `folder`, the one
   * open when the user asked, unless they join a queue that has a folder.
   */
  async #addFromPanel<T>(folder: string, add: () => T): Promise<Awaited<T>> {
    const previous = this.#addingTo
    this.#addingTo = folder
    try {
      return await add()
    } finally {
      this.#addingTo = previous
    }
  }

  #addLocalFiles(files: File[], folder: string): void {
    // Synchronous, unlike #addFromPanel: restored before anything else runs.
    const previous = this.#addingTo
    this.#addingTo = folder
    try {
      this.uppy.addFiles(
        files.map((file) => ({
          name: file.name,
          type: file.type,
          data: file,
          source: this.id,
          isRemote: false,
          // Tells apart same-named files from different dropped folders.
          meta: {
            relativePath:
              (file as File & { relativePath?: string }).relativePath ||
              file.webkitRelativePath ||
              null,
          } as unknown as M,
        })),
      )
    } catch (err) {
      // Uppy already told the user.
      this.uppy.log(err as Error)
    } finally {
      this.#addingTo = previous
    }
  }

  /** A new queue is stored in the folder open when its first files arrive. */
  #onFilesAdded = (files: UppyFile<M, B>[]): void => {
    if (files.length === 0) return
    if (this.#isBound(new Set(files.map((file) => file.id)))) return
    const { authenticated, loading } = this.getPluginState()
    // Only this panel's own additions go to the folder it captured: files
    // added elsewhere meanwhile (say, while Done lists folders) don't.
    const ownAddition =
      this.#addingTo !== undefined &&
      files.every((file) => file.source === this.id)
    this.#addedIn = ownAddition
      ? this.#addingTo
      : authenticated && !loading
        ? this.#openUploadFolder
        : undefined
  }

  /**
   * Files dropped on this panel (Dashboard hands them over): stored in the
   * folder open at the drop, even if the panel shows another one by the time
   * they are read.
   *
   * @experimental `@uppy/transloadit-storage` is experimental: its options,
   * behaviour and Companion endpoints will change incompatibly, also in
   * minor releases.
   */
  async handlePanelDrop(event: DragEvent): Promise<void> {
    if (!event.dataTransfer || !this.#canAddHere()) return
    const folder = this.#openUploadFolder
    const sessionChanges = this.#sessionChanges
    let reported = false
    const files = await getDroppedFiles(event.dataTransfer, {
      logDropError: (error: Error) => {
        this.uppy.log(error, 'error')
        // Likely all the same: show one.
        if (!reported) this.uppy.info(error.message, 'error')
        reported = true
      },
    })
    if (files.length === 0) return
    // The folder belongs to a session that ended or changed while these were read.
    if (sessionChanges !== this.#sessionChanges) return
    // Another addition may have given the queue a folder while these were read.
    if (
      this.#storesUploads &&
      this.#isBound() &&
      this.uploadFolderKey !== folder
    ) {
      this.uppy.info(this.i18n('uploadQueuedElsewhere'), 'info', 5000)
      return
    }
    this.#addLocalFiles(files, folder)
  }

  override builtInActions(): ProviderAction<M, B>[] {
    const { getSmartCdnUrl, getDownloadUrl } = this.opts
    const actions = super.builtInActions()
    if (getDownloadUrl) {
      // Before the destructive action, which stays last.
      const deleteIndex = actions.findIndex(({ id }) => id === 's3:delete')
      actions.splice(deleteIndex === -1 ? actions.length : deleteIndex, 0, {
        id: 'transloadit:download',
        label: this.i18n('download'),
        appliesTo: 'file',
        refresh: false,
        run: async ({ item }) => {
          download(
            await getDownloadUrl(S3.keyOf(item.id)),
            this.i18n('downloadFailed'),
          )
        },
      })
    }
    if (getSmartCdnUrl) {
      actions.unshift({
        id: 'transloadit:copySmartCdnUrl',
        label: this.i18n('copySmartCdnUrl'),
        appliesTo: 'file',
        refresh: false,
        run: async ({ item, uppy, view }) => {
          const url = await getSmartCdnUrl(S3.keyOf(item.id))
          try {
            await navigator.clipboard.writeText(url)
            uppy.info(this.i18n('copiedSmartCdnUrl'), 'info', 3000)
          } catch {
            // No clipboard access (permission denied, insecure origin): show the
            // URL in a dialog so it can be copied by hand.
            await view.prompt({
              title: this.i18n('smartCdnUrlPrompt'),
              defaultValue: url,
            })
          }
        },
      })
    }
    return actions
  }

  override builtInToolbarActions(): ProviderToolbarAction<M, B>[] {
    const actions = super.builtInToolbarActions()
    const { onUploadRequest } = this.opts
    // Uploads land in the open folder: only a session that may write.
    if ((!this.#disconnectUploader && !onUploadRequest) || !this.canWrite)
      return actions
    return [
      {
        id: 'transloadit:uploadFiles',
        label: this.i18n('uploadFiles'),
        refresh: false,
        // The host app can take over (e.g. a full Dashboard modal with remote
        // sources); otherwise a plain file picker owned by the widget. Either
        // way files go into the folder that is open (storeUploads builds the
        // Assembly params). The view does not run it while a folder lists.
        run: () => {
          if (!this.#canAddHere()) return
          if (onUploadRequest) onUploadRequest({ prefix: openFolderKey(this) })
          else this.#pickFiles()
        },
      },
      ...actions,
    ]
  }

  /** Lets the user pick local files and adds them to Uppy. */
  #pickFiles(): void {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.style.display = 'none'
    input.addEventListener('change', () => {
      input.remove()
      if (this.#canAddHere()) {
        this.#addLocalFiles(
          Array.from(input.files ?? []),
          this.#openUploadFolder,
        )
      }
    })
    input.addEventListener('cancel', () => {
      input.remove()
    })
    document.body.appendChild(input)
    input.click()
  }

  #disconnectUploader?: () => void

  #refreshProgress(previous: unknown, message: unknown): void {
    if (
      typeof previous !== 'string' ||
      typeof message !== 'string' ||
      previous === message
    )
      return
    const updates: Record<string, Partial<UppyFile<M, B>>> = {}
    for (const file of this.uppy.getFiles()) {
      const { id, progress } = file
      const { postprocess } = progress
      if (postprocess?.message !== previous) continue
      if (
        !(file as { transloadit?: { assembly?: string } }).transloadit?.assembly
      )
        continue
      updates[id] = {
        progress: { ...progress, postprocess: { ...postprocess, message } },
      }
    }
    if (Object.keys(updates).length) {
      this.uppy.patchFilesState(updates)
      // Nested setState inside a state-update listener renders before Core's
      // outer updateAll(nextState); flush once so debounced UI sees the latest.
      queueMicrotask(() => {
        if (this.uppy.getPlugin(this.id) === this) {
          this.uppy.setState(undefined)
        }
      })
    }
  }

  #configureUploads(storeUploads: StoreUploadsOptions): void {
    const storeUploadsSnapshot = { ...storeUploads }
    const uploader = getStoreUploader(this.uppy, storeUploadsSnapshot)
    const previousOptions = uploader.opts.assemblyOptions
    const release = waitForEncoding(uploader)
    const assemblyOptions = assemblyOptionsForStorage(
      this.uppy,
      this.id,
      storeUploadsSnapshot,
    )
    let originalLocale: PluginOpts['locale']
    let generatedLocale: PluginOpts['locale']
    let lastEncoding: unknown = uploader.opts.locale?.strings?.encoding

    // Both plugins' setOptions() trigger a state update. Only the exact locale
    // we installed is ours, even if the app supplies the same text later.
    const refreshLocale = () => {
      if (this.#disconnectUploader !== disconnect) return
      if (uploader.opts.assemblyOptions !== assemblyOptions) {
        detach()
        return
      }
      const current: PluginOpts['locale'] = uploader.opts.locale
      if (!generatedLocale || current !== generatedLocale) {
        generatedLocale = undefined
        if (current?.strings?.encoding != null) {
          const nextEncoding = current.strings.encoding
          this.#refreshProgress(lastEncoding, nextEncoding)
          lastEncoding = nextEncoding
          return
        }
        originalLocale = current
        // An explicitly undefined key would mask the uploader's fallback
        // when we restore its locale.
        if (current?.strings && 'encoding' in current.strings) {
          const { encoding: _, ...strings } = current.strings
          originalLocale = { ...current, strings }
        }
      }
      const storingKey = 'storing' as const
      const globalStrings = this.uppy.opts.locale?.strings
      const encoding =
        this.opts.locale?.strings?.[storingKey] ??
        globalStrings?.[storingKey] ??
        globalStrings?.encoding ??
        locale.strings[storingKey]
      if (current?.strings?.encoding === encoding) {
        this.#refreshProgress(lastEncoding, encoding)
        lastEncoding = encoding
        return
      }
      generatedLocale = {
        ...originalLocale,
        strings: { ...originalLocale?.strings, encoding },
      }
      uploader.setOptions({ locale: generatedLocale })
      this.#refreshProgress(lastEncoding, encoding)
      lastEncoding = encoding
    }

    const onRemove = (plugin: UnknownPlugin<M, B>) => {
      if (plugin.id === uploader.id) detach(true)
    }
    const detach = (removingUploader = false) => {
      disconnect(removingUploader)
      // Storage is still mounted. Rebuild the toolbar without the upload action.
      if (this.view) super.setOptions({})
    }
    const disconnect = (removingUploader = false) => {
      this.uppy.off('state-update', refreshLocale)
      this.uppy.off('plugin-remove', onRemove)
      this.#disconnectUploader = undefined
      release?.(removingUploader)
      const restoreAssembly = uploader.opts.assemblyOptions === assemblyOptions
      const restoreLocale =
        generatedLocale && uploader.opts.locale === generatedLocale
      if (restoreAssembly || restoreLocale) {
        const patch = {
          ...(restoreAssembly && { assemblyOptions: previousOptions }),
          ...(restoreLocale && { locale: originalLocale }),
        }
        if (removingUploader || this.uppy.getPlugin(uploader.id) !== uploader) {
          uploader.opts = { ...uploader.opts, ...patch }
        } else {
          uploader.setOptions(patch)
        }
      }
    }

    this.#disconnectUploader = disconnect
    this.uppy.on('state-update', refreshLocale)
    this.uppy.on('plugin-remove', onRemove)
    uploader.setOptions({ assemblyOptions })
  }

  override setOptions(
    newOpts: Partial<Omit<TransloaditStorageOptions<M, B>, 'storeUploads'>>,
  ): void {
    // The uploader registers its processors at install time.
    const options = { ...newOpts, storeUploads: this.opts.storeUploads }
    super.setOptions(options)
  }

  override install(): void {
    const { storeUploads, reopenAfterUpload } = this.opts
    if (storeUploads) this.#configureUploads(storeUploads)
    super.install()
    // Done adds the picked files, like the toolbar and drops: in the open folder.
    const { donePicking } = this.view
    this.view.donePicking = async () =>
      // A running Done or operation: refuse silently, as the view does.
      !this.view.isLoading &&
      this.#canAddHere() &&
      this.#addFromPanel(this.#openUploadFolder, donePicking)
    this.uppy.on('files-added', this.#onFilesAdded)
    if (reopenAfterUpload) this.uppy.on('complete', this.#reopenAfterUpload)
  }

  override uninstall(): void {
    this.#disconnectUploader?.()
    this.uppy.off('complete', this.#reopenAfterUpload)
    this.uppy.off('files-added', this.#onFilesAdded)
    super.uninstall()
  }

  /**
   * `complete` fires once every uploader, including @uppy/transloadit's
   * post-processing (waitForEncoding), has finished — so the stored files
   * exist by now. Clearing on the next macrotask lets the other `complete`
   * listeners (Dashboard's own success state) run on the final result first.
   */
  #canReopenAfterUpload(result: UploadResult<M, B>): boolean {
    if (result.failed?.length || !result.successful?.length) return false
    // The completing batch is still active while complete handlers run.
    const successful = new Set(
      result.successful.flatMap(({ id }) => {
        const file = this.uppy.getFile(id)
        return file?.progress.uploadComplete && file.error == null ? [id] : []
      }),
    )
    return !this.#hasQueuedFiles(successful)
  }

  #reopenAfterUpload = (result: UploadResult<M, B>): void => {
    if (!this.#canReopenAfterUpload(result)) return
    const destination = this.#addedIn ?? this.#openUploadFolder
    const destinationId =
      destination === this.#uploadRoot
        ? this.rootFolderId
        : encodeURIComponent(destination)
    setTimeout(() => {
      if (!this.#canReopenAfterUpload(result)) return
      const { partialTree } = this.getPluginState()
      if (partialTree == null) return
      // Relist the uploaded folder when opened again, preserving selections
      // in other cached folders while the panel refreshes its current view.
      this.setPluginState({
        partialTree: partialTree.map((node) =>
          node.type !== 'file' && node.id === destinationId
            ? { ...node, cached: false, nextPagePath: null }
            : node,
        ),
      })
      try {
        this.uppy.clear()
      } catch {
        // Some uploaders refuse to clear mid-flight; the refresh matters more.
      }
      // A headless manager has no panel to return to.
      if (this.opts.mode !== 'manager') {
        const dashboard = this.uppy.getPlugin('Dashboard') as
          | { showPanel?: (id: string) => void }
          | undefined
        dashboard?.showPanel?.(this.id)
      }
      this.view.refreshCurrentFolder()
    }, 0)
  }
}

declare module '@uppy/core' {
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    TransloaditStorage: TransloaditStorage<M, B>
  }
}
