/* global AggregateError */

import type { h } from 'preact'
import type { Promisable } from 'type-fest'

import type BasePlugin from './BasePlugin.js'
import type Provider from './companion-client/Provider.js'
import type SearchProvider from './companion-client/SearchProvider.js'
import type ProviderView from './provider-views/ProviderView/ProviderView.js'
import type { Restrictions, ValidateableFile } from './Restricter.js'
import type { Store } from './store/index.js'
import type {
  Body,
  CompanionFile,
  FileProgressNotStarted,
  FileProgressStarted,
  I18n,
  Locale,
  LocalUppyFile,
  Meta,
  MinimalRequiredUppyFile,
  OptionalPluralizeLocale,
  RemoteUppyFile,
  UppyFile,
  UppyFileId,
} from './utils/index.js'

import throttle from 'lodash/throttle.js'
import { nanoid } from 'nanoid/non-secure'

import packageJson from '../package.json' with { type: 'json' }
import getFileName from './getFileName.js'
import locale from './locale.js'
import { debugLogger, justErrorsLogger } from './loggers.js'
import {
  defaultOptions as defaultRestrictionOptions,
  Restricter,
  RestrictionError,
} from './Restricter.js'
import DefaultStore from './store/index.js'
import supportsUploadProgress from './supportsUploadProgress.js'
import createEmitter from './utils/createEmitter.js'
import {
  getErrorMessage,
  getFileNameAndExtension,
  getFileType,
  getSafeFileId,
  isRestrictionError,
  Translator,
  toError,
} from './utils/index.js'
import { NETWORK_ERROR_MESSAGE } from './utils/NetworkError.js'

export type Processor = (
  fileIDs: string[],
  uploadID: string,
  // biome-ignore lint/suspicious/noConfusingVoidType: ...
) => Promise<unknown> | void

type LogLevel = 'info' | 'warning' | 'error' | 'success'

export type UnknownPlugin<
  M extends Meta,
  B extends Body,
  PluginState extends Record<string, unknown> = Record<string, unknown>,
> = BasePlugin<any, M, B, PluginState>

/**
 * ids are always `string`s, except the root folder's id can be `null`
 */
export type PartialTreeId = string | null

export type PartialTreeStatusFile = 'checked' | 'unchecked'
export type PartialTreeStatus = PartialTreeStatusFile | 'partial'

export type PartialTreeFile = {
  type: 'file'
  id: string

  /**
   * There exist two types of restrictions:
   * - individual restrictions (`allowedFileTypes`, `minFileSize`, `maxFileSize`), and
   * - aggregate restrictions (`maxNumberOfFiles`, `maxTotalFileSize`).
   *
   * `.restrictionError` reports whether this file passes individual restrictions.
   *
   */
  restrictionError: string | null

  status: PartialTreeStatusFile
  parentId: PartialTreeId
  data: CompanionFile

  /**
   * `true` while no listing of its folder has included it: a search result or a
   * deep link added it first. A folder shows these after its loaded pages.
   */
  unlisted?: true
}

export type PartialTreeFolderNode = {
  type: 'folder'
  id: string

  /**
   * Consider `(.nextPagePath, .cached)` a composite key that can represent 4 states:
   * - `{ cached: true, nextPagePath: null }` - we fetched all pages in this folder
   * - `{ cached: true, nextPagePath: 'smth' }` - we fetched 1st page, and there are still pages left to fetch in this folder
   * - `{ cached: false, nextPagePath: null }` - we didn't fetch the 1st page in this folder
   * - `{ cached: false, nextPagePath: 'someString' }` - ❌ CAN'T HAPPEN ❌
   */
  cached: boolean
  nextPagePath: PartialTreeId

  status: PartialTreeStatus
  parentId: PartialTreeId
  data: Pick<
    CompanionFile,
    'name' | 'icon' | 'thumbnail' | 'isFolder' | 'author' | 'custom'
  >

  /**
   * `true` while no listing of its folder has included it: a search result or a
   * deep link added it first. A folder shows these after its loaded pages.
   */
  unlisted?: true
}

export type PartialTreeFolderRoot = {
  type: 'root'
  id: PartialTreeId

  cached: boolean
  nextPagePath: PartialTreeId
}

export type PartialTreeFolder = PartialTreeFolderNode | PartialTreeFolderRoot

/**
 * PartialTree has the following structure.
 *
 *           FolderRoot
 *         ┌─────┴─────┐
 *     FolderNode     File
 *   ┌─────┴────┐
 *  File      File
 *
 * Root folder is called `PartialTreeFolderRoot`,
 * all other folders are called `PartialTreeFolderNode`, because they are "internal nodes".
 *
 * It's possible for `PartialTreeFolderNode` to be a leaf node if it doesn't contain any files.
 */
export type PartialTree = (PartialTreeFile | PartialTreeFolder)[]

/**
 * @experimental Part of the file-management API added for `@uppy/s3`: it
 * will change incompatibly, also in minor releases.
 */
export type PromptOptions = {
  title: string
  label?: string | undefined
  defaultValue?: string | undefined
  confirmLabel?: string | undefined
}

/**
 * @experimental Part of the file-management API added for `@uppy/s3`: it
 * will change incompatibly, also in minor releases.
 */
export type ConfirmOptions = {
  title: string
  message?: string | undefined
  confirmLabel?: string | undefined
  danger?: boolean | undefined
}

/**
 * An inline prompt/confirm dialog a provider view is currently showing.
 *
 * @experimental Part of the file-management API added for `@uppy/s3`: it
 * will change incompatibly, also in minor releases.
 */
export type ProviderDialogState =
  | ({ kind: 'prompt' } & PromptOptions)
  | ({ kind: 'confirm' } & ConfirmOptions)

export type UnknownProviderPluginState = {
  authenticated: boolean | undefined
  didFirstRender: boolean
  searchString: string
  loading: boolean | string
  partialTree: PartialTree
  currentFolderId: PartialTreeId
  username: string | null
  searchResults?: string[] | undefined
  dialog?: ProviderDialogState | undefined
  /** Manager mode: the detail item a headless UI shows. */
  detailItemId?: string | undefined
}

// Extended via module augmentation. `Record<never, …>` adds no keys, but references
// the type parameters so they aren't reported as unused.
export interface PluginTypeRegistry<M extends Meta, B extends Body>
  extends Record<never, [M, B]> {}

export interface AsyncStore {
  getItem: (key: string) => Promisable<string | null>
  setItem: (key: string, value: string) => Promisable<void>
  removeItem: (key: string) => Promisable<void>
}

/**
 * This is a base for a provider that does not necessarily use the Companion-assisted OAuth2 flow
 */
export interface BaseProviderPlugin {
  title: string
  icon: () => h.JSX.Element
  storage: AsyncStore
}

/*
 * UnknownProviderPlugin can be any Companion plugin (such as Google Drive)
 * that uses the Companion-assisted OAuth flow.
 * As the plugins are passed around throughout Uppy we need a generic type for this.
 *
 * Note that this is the *plugin* class, not a version of the `Provider` class.
 * `Provider` does operate on Companion plugins with `uppy.getPlugin()`.
 */
export type UnknownProviderPlugin<
  M extends Meta,
  B extends Body,
> = UnknownPlugin<M, B, UnknownProviderPluginState> &
  BaseProviderPlugin & {
    rootFolderId: string | null
    files: UppyFile<M, B>[]
    // Structural subset of the real `Provider` class,structural rather than the nominal class type so custom
    // providers matching the public surface aren't forced to inherit from `Provider`.
    provider: Pick<
      Provider<M, B>,
      | 'name'
      | 'provider'
      | 'login'
      | 'logout'
      | 'fetchPreAuthToken'
      | 'fileUrl'
      | 'list'
      | 'search'
    >
    view: ProviderView<M, B>
  }

/*
 * UnknownSearchProviderPlugin can be any search Companion plugin (such as Unsplash).
 * As the plugins are passed around throughout Uppy we need a generic type for this.
 *
 * Note that this is the *plugin* class, not a version of the `SearchProvider` class.
 * `SearchProvider` does operate on Companion plugins with `uppy.getPlugin()`.
 */
export type UnknownSearchProviderPluginState = {
  isInputMode: boolean
} & Pick<
  UnknownProviderPluginState,
  'loading' | 'searchString' | 'partialTree' | 'currentFolderId'
>
export type UnknownSearchProviderPlugin<
  M extends Meta,
  B extends Body,
> = UnknownPlugin<M, B, UnknownSearchProviderPluginState> &
  BaseProviderPlugin & {
    // Structural subset of the real `SearchProvider` class (see note above).
    provider: Pick<
      SearchProvider<M, B>,
      'name' | 'provider' | 'fileUrl' | 'search'
    >
  }

// for better readability
export type UploadId = string

export interface UploadResult<M extends Meta, B extends Body> {
  successful?: UppyFile<M, B>[]
  failed?: UppyFile<M, B>[]
  uploadID?: UploadId
  [key: string]: unknown
}

interface CurrentUpload<M extends Meta, B extends Body> {
  fileIDs: UppyFileId[]
  step: number
  result: UploadResult<M, B>
}

// TODO: can we use namespaces in other plugins to populate this?
interface Plugins extends Record<string, Record<string, unknown> | undefined> {}

type UppyFilesMap<M extends Meta, B extends Body> = {
  [key: UppyFileId]: UppyFile<M, B>
}

export interface State<M extends Meta, B extends Body>
  extends Record<string, unknown> {
  meta: M
  capabilities: {
    uploadProgress: boolean
    individualCancellation: boolean
    resumableUploads: boolean
    isMobileDevice?: boolean
    darkMode?: boolean
  }
  currentUploads: Record<UploadId, CurrentUpload<M, B>>
  allowNewUpload: boolean
  /** `recoveredState` is a special version of state in which the files don't have any data (because the data was never stored) */
  recoveredState:
    | (Omit<Pick<State<M, B>, 'currentUploads'>, 'files'> & {
        files: Record<UppyFileId, Omit<UppyFile<M, B>, 'data'>>
      })
    | null
  error: string | null
  files: UppyFilesMap<M, B>
  info: Array<{
    isHidden?: boolean
    type: LogLevel
    message: string
    details?: string | Record<string, string> | null
  }>
  plugins: Plugins
  totalProgress: number
  companion?: Record<string, string>
}

export interface UppyOptions<M extends Meta, B extends Body> {
  id?: string
  autoProceed?: boolean
  /**
   * One file at a time: a newly added file takes the place of the current
   * one, once it has passed the restrictions. For an avatar, a logo, a cover
   * image. Implies `restrictions.maxNumberOfFiles: 1`.
   */
  singleFile?: boolean
  /**
   * @deprecated Use allowMultipleUploadBatches
   */
  allowMultipleUploads?: boolean
  allowMultipleUploadBatches?: boolean
  logger?: typeof debugLogger
  debug?: boolean
  restrictions: Restrictions
  meta?: M
  onBeforeFileAdded?: (
    currentFile: UppyFile<M, B>,
    files: { [key: string]: UppyFile<M, B> },
  ) => UppyFile<M, B> | boolean | undefined
  onBeforeUpload?: (files: {
    [key: string]: UppyFile<M, B>
  }) => { [key: string]: UppyFile<M, B> } | boolean
  locale?: Locale
  store?: Store<State<M, B>>
  infoTimeout?: number
}

export interface UppyOptionsWithOptionalRestrictions<
  M extends Meta,
  B extends Body,
> extends Omit<UppyOptions<M, B>, 'restrictions'> {
  restrictions?: Partial<Restrictions>
}

// The user facing type for UppyOptions used in uppy.setOptions()
type MinimalRequiredOptions<M extends Meta, B extends Body> = Partial<
  Omit<UppyOptions<M, B>, 'locale' | 'meta' | 'restrictions'> & {
    locale: OptionalPluralizeLocale
    meta: Partial<M>
    restrictions: Partial<Restrictions>
  }
>

export type NonNullableUppyOptions<M extends Meta, B extends Body> = Required<
  UppyOptions<M, B>
>

export interface _UppyEventMap<M extends Meta, B extends Body> {
  'back-online': () => void
  'cancel-all': () => void
  complete: (result: UploadResult<M, B>) => void
  error: (
    error: { name: string; message: string; details?: string },
    file?: UppyFile<M, B>,
    response?: UppyFile<M, B>['response'],
  ) => void
  'file-added': (file: UppyFile<M, B>) => void
  'file-removed': (file: UppyFile<M, B>) => void
  'files-added': (files: UppyFile<M, B>[]) => void
  'info-hidden': () => void
  'info-visible': () => void
  'is-offline': () => void
  'is-online': () => void
  'pause-all': () => void
  'plugin-added': (plugin: UnknownPlugin<any, any>) => void
  'plugin-remove': (plugin: UnknownPlugin<any, any>) => void
  'postprocess-complete': (
    file: UppyFile<M, B> | undefined,
    progress?: NonNullable<FileProgressStarted['preprocess']>,
  ) => void
  'postprocess-progress': (
    file: UppyFile<M, B> | undefined,
    progress: NonNullable<FileProgressStarted['postprocess']>,
  ) => void
  'preprocess-complete': (
    file: UppyFile<M, B> | undefined,
    progress?: NonNullable<FileProgressStarted['preprocess']>,
  ) => void
  'preprocess-progress': (
    file: UppyFile<M, B> | undefined,
    progress: NonNullable<FileProgressStarted['preprocess']>,
  ) => void
  progress: (progress: number) => void
  // Method syntax (bivariant parameter) so plugins can narrow `pluginData`
  // through module augmentation, as @uppy/transloadit does.
  restored(pluginData: unknown): void
  'restore-confirmed': () => void
  'restriction-failed': (file: UppyFile<M, B> | undefined, error: Error) => void
  'resume-all': () => void
  'retry-all': (files: UppyFile<M, B>[]) => void
  'state-update': (
    prevState: State<M, B>,
    nextState: State<M, B>,
    patch?: Partial<State<M, B>>,
  ) => void
  upload: (uploadID: string, files: UppyFile<M, B>[]) => void
  'upload-error': (
    file: UppyFile<M, B> | undefined,
    error: { name: string; message: string; details?: string },
    response?:
      | Omit<NonNullable<UppyFile<M, B>['response']>, 'uploadURL'>
      | undefined,
  ) => void
  'upload-pause': (file: UppyFile<M, B> | undefined, isPaused: boolean) => void
  'upload-progress': (
    file: UppyFile<M, B> | undefined,
    progress: FileProgressStarted,
  ) => void
  'upload-retry': (file: UppyFile<M, B>) => void
  'upload-stalled': (
    error: { message: string; details?: string },
    files: UppyFile<M, B>[],
  ) => void
  'upload-success': (
    file: UppyFile<M, B> | undefined,
    response: NonNullable<UppyFile<M, B>['response']>,
  ) => void
}

export interface UppyEventMap<M extends Meta, B extends Body>
  extends _UppyEventMap<M, B> {
  'upload-start': (files: UppyFile<M, B>[]) => void
}

/** `OmitFirstArg<typeof someArray>` is the type of the returned value of `someArray.slice(1)`. */
type OmitFirstArg<T> = T extends [any, ...infer U] ? U : never

const defaultUploadState = {
  totalProgress: 0,
  allowNewUpload: true,
  error: null,
  recoveredState: null,
}

/**
 * Uppy Core module.
 * Manages plugins, state updates, acts as an event bus,
 * adds/removes files and metadata.
 */
export class Uppy<
  M extends Meta = Meta,
  B extends Body = Record<string, never>,
> {
  static VERSION = packageJson.version

  #plugins: Record<string, UnknownPlugin<M, B>[]> = Object.create(null)

  #restricter

  #storeUnsubscribe

  #emitter = createEmitter()

  #preProcessors: Set<Processor> = new Set()

  #uploaders: Set<Processor> = new Set()

  #postProcessors: Set<Processor> = new Set()

  defaultLocale: OptionalPluralizeLocale

  locale!: Locale

  // The user optionally passes in options, but we set defaults for missing options.
  // We consider all options present after the contructor has run.
  opts: NonNullableUppyOptions<M, B>

  store: NonNullableUppyOptions<M, B>['store']

  // Warning: do not use this from a plugin, as it will cause the plugins' translations to be missing
  i18n!: I18n

  i18nArray!: Translator['translateArray']

  scheduledAutoProceed: ReturnType<typeof setTimeout> | null = null

  wasOffline = false

  /**
   * Instantiate Uppy
   */
  constructor(opts?: UppyOptionsWithOptionalRestrictions<M, B>) {
    this.defaultLocale = locale

    const defaultOptions: UppyOptions<Record<string, unknown>, B> = {
      id: 'uppy',
      autoProceed: false,
      singleFile: false,
      allowMultipleUploadBatches: true,
      debug: false,
      restrictions: defaultRestrictionOptions,
      meta: {},
      // with `singleFile`, picking the same file again replaces it like any other
      onBeforeFileAdded: (file, files) =>
        this.opts.singleFile || !Object.hasOwn(files, file.id),
      onBeforeUpload: (files) => files,
      store: new DefaultStore(),
      logger: justErrorsLogger,
      infoTimeout: 5000,
    }

    const merged = { ...defaultOptions, ...opts } as Omit<
      NonNullableUppyOptions<M, B>,
      'restrictions'
    >
    // Merge default options with the ones set by user,
    // making sure to merge restrictions too
    this.opts = this.#withSingleFile(
      {
        ...merged,
        restrictions: {
          ...(defaultOptions.restrictions as Restrictions),
          ...opts?.restrictions,
        },
      },
      opts?.restrictions?.maxNumberOfFiles != null,
    )

    // Support debug: true for backwards-compatability, unless logger is set in opts
    // opts instead of this.opts to avoid comparing objects — we set logger: justErrorsLogger in defaultOptions
    if (opts?.logger && opts.debug) {
      this.log(
        'You are using a custom `logger`, but also set `debug: true`, which uses built-in logger to output logs to console. Ignoring `debug: true` and using your custom `logger`.',
        'warning',
      )
    } else if (opts?.debug) {
      this.opts.logger = debugLogger
    }

    this.log(`Using Core v${Uppy.VERSION}`)

    this.i18nInit()

    this.store = this.opts.store
    this.setState({
      ...defaultUploadState,
      plugins: {},
      files: {},
      currentUploads: {},
      capabilities: {
        uploadProgress: supportsUploadProgress(),
        individualCancellation: true,
        resumableUploads: false,
      },
      meta: { ...this.opts.meta },
      info: [],
    })

    this.#restricter = new Restricter<M, B>(
      () => this.opts,
      () => this.i18n,
    )

    this.#storeUnsubscribe = this.store.subscribe(
      (prevState, nextState, patch) => {
        this.emit('state-update', prevState, nextState, patch)
        this.updateAll(nextState)
      },
    )

    // Exposing uppy object on window for debugging and testing
    if (this.opts.debug && typeof window !== 'undefined') {
      // @ts-expect-error Mutating the global object for debug purposes
      window[this.opts.id] = this
    }

    this.#addListeners()
  }

  emit<T extends keyof UppyEventMap<M, B>>(
    event: T,
    ...args: Parameters<UppyEventMap<M, B>[T]>
  ): void {
    this.#emitter.emit(event, ...args)
  }

  on<K extends keyof UppyEventMap<M, B>>(
    event: K,
    callback: UppyEventMap<M, B>[K],
  ): this {
    this.#emitter.on(event, callback)
    return this
  }

  once<K extends keyof UppyEventMap<M, B>>(
    event: K,
    callback: UppyEventMap<M, B>[K],
  ): this {
    this.#emitter.once(event, callback)
    return this
  }

  off<K extends keyof UppyEventMap<M, B>>(
    event: K,
    callback: UppyEventMap<M, B>[K],
  ): this {
    this.#emitter.off(event, callback)
    return this
  }

  /**
   * Iterate on all plugins and run `update` on them.
   * Called each time state changes.
   *
   */
  updateAll(state: Partial<State<M, B>>): void {
    this.iteratePlugins((plugin: UnknownPlugin<M, B>) => {
      plugin.update(state)
    })
  }

  /**
   * Updates state with a patch
   */
  setState(patch?: Partial<State<M, B>>): void {
    this.store.setState(patch)
  }

  /**
   * Returns current state.
   */
  getState(): State<M, B> {
    return this.store.getState()
  }

  patchFilesState(filesWithNewState: {
    [id: string]: Partial<UppyFile<M, B>>
  }): void {
    const existingFilesState = this.getState().files

    this.setState({
      files: {
        ...existingFilesState,
        ...Object.fromEntries(
          Object.entries(filesWithNewState).map(([fileID, newFileState]) => [
            fileID,
            {
              ...existingFilesState[fileID],
              ...newFileState,
            },
          ]),
        ),
      } as UppyFilesMap<M, B>,
    })
  }

  /**
   * Shorthand to set state for a specific file.
   */
  setFileState(fileID: string, state: Partial<UppyFile<M, B>>): void {
    if (!this.getState().files[fileID]) {
      throw new Error(
        `Can’t set state for ${fileID} (the file could have been removed)`,
      )
    }

    this.patchFilesState({ [fileID]: state })
  }

  i18nInit(): void {
    const onMissingKey = (key: string): void =>
      this.log(`Missing i18n string: ${key}`, 'error')
    const translator = new Translator([this.defaultLocale, this.opts.locale], {
      onMissingKey,
    })
    this.i18n = translator.translate.bind(translator)
    this.i18nArray = translator.translateArray.bind(translator)
    this.locale = translator.locale
  }

  /** Whether the limit of one file was set by `singleFile`, not by the user. */
  #singleFileSetLimit = false

  /**
   * `singleFile` is a file limit of one, so set it, and refuse another limit
   * instead of silently ignoring one of the two options. A limit that came
   * with the option goes with it; one the user gave (`limitGiven`) stays.
   */
  #withSingleFile(
    opts: NonNullableUppyOptions<M, B>,
    limitGiven: boolean,
  ): NonNullableUppyOptions<M, B> {
    const { maxNumberOfFiles } = opts.restrictions
    const withLimit = (limit: number | null) => ({
      ...opts,
      restrictions: { ...opts.restrictions, maxNumberOfFiles: limit },
    })
    let implied = limitGiven ? false : this.#singleFileSetLimit
    let result = opts

    if (opts.singleFile) {
      if (maxNumberOfFiles != null && maxNumberOfFiles !== 1) {
        throw new TypeError(
          `\`singleFile: true\` cannot be combined with \`restrictions.maxNumberOfFiles: ${maxNumberOfFiles}\``,
        )
      }
      if (maxNumberOfFiles == null) implied = true
      result = withLimit(1)
    } else {
      if (implied && maxNumberOfFiles === 1) result = withLimit(null)
      implied = false
    }

    this.#singleFileSetLimit = implied
    return result
  }

  setOptions(newOpts: MinimalRequiredOptions<M, B>): void {
    this.opts = this.#withSingleFile(
      {
        ...this.opts,
        ...(newOpts as UppyOptions<M, B>),
        restrictions: {
          ...this.opts.restrictions,
          ...newOpts?.restrictions,
        },
      },
      newOpts?.restrictions?.maxNumberOfFiles != null,
    )

    if (newOpts.meta) {
      this.setMeta(newOpts.meta)
    }

    this.i18nInit()

    if (newOpts.locale) {
      this.iteratePlugins((plugin) => {
        // Refresh translations and cached labels without replacing plugin options.
        plugin.setOptions({})
      })
    }

    // Note: this is not the preact `setState`, it's an internal function that has the same name.
    this.setState(undefined) // so that UI re-renders with new options
  }

  resetProgress(): void {
    const defaultProgress: Omit<FileProgressNotStarted, 'bytesTotal'> = {
      percentage: 0,
      bytesUploaded: false,
      uploadComplete: false,
      uploadStarted: null,
    }
    const files = { ...this.getState().files }
    const updatedFiles: State<M, B>['files'] = Object.create(null)

    for (const fileID of Object.keys(files)) {
      updatedFiles[fileID] = {
        ...files[fileID],
        progress: {
          ...files[fileID].progress,
          ...defaultProgress,
        },
        // @ts-expect-error these types are inserted
        // into the namespace in their respective packages
        // but core isn't aware of those
        tus: undefined,
        transloadit: undefined,
        s3Multipart: undefined,
      }
    }

    this.setState({ files: updatedFiles, ...defaultUploadState })
  }

  clear(): void {
    const { capabilities, currentUploads } = this.getState()
    if (
      Object.keys(currentUploads).length > 0 &&
      !capabilities.individualCancellation
    ) {
      throw new Error(
        'The installed uploader plugin does not allow removing files during an upload.',
      )
    }

    this.setState({ ...defaultUploadState, files: {}, currentUploads: {} })
  }

  addPreProcessor(fn: Processor): void {
    this.#preProcessors.add(fn)
  }

  removePreProcessor(fn: Processor): boolean {
    return this.#preProcessors.delete(fn)
  }

  addPostProcessor(fn: Processor): void {
    this.#postProcessors.add(fn)
  }

  removePostProcessor(fn: Processor): boolean {
    return this.#postProcessors.delete(fn)
  }

  addUploader(fn: Processor): void {
    this.#uploaders.add(fn)
  }

  removeUploader(fn: Processor): boolean {
    return this.#uploaders.delete(fn)
  }

  setMeta(data: Partial<M>): void {
    const updatedMeta = { ...this.getState().meta, ...data }
    const updatedFiles = { ...this.getState().files }

    for (const fileID of Object.keys(updatedFiles)) {
      updatedFiles[fileID] = {
        ...updatedFiles[fileID],
        meta: { ...updatedFiles[fileID].meta, ...data },
      }
    }

    this.log('Adding metadata:')
    this.log(data)

    this.setState({
      meta: updatedMeta,
      files: updatedFiles,
    })
  }

  setFileMeta(fileID: string, data: State<M, B>['meta']): void {
    const updatedFiles = { ...this.getState().files }
    if (!updatedFiles[fileID]) {
      this.log(
        `Was trying to set metadata for a file that has been removed: ${fileID}`,
      )
      return
    }
    const newMeta = { ...updatedFiles[fileID].meta, ...data }
    updatedFiles[fileID] = { ...updatedFiles[fileID], meta: newMeta }
    this.setState({ files: updatedFiles })
  }

  /**
   * Get a file object.
   */
  getFile(fileID: string): UppyFile<M, B> {
    return this.getState().files[fileID]
  }

  /**
   * Get all files in an array.
   */
  getFiles(): UppyFile<M, B>[] {
    const { files } = this.getState()
    return Object.values(files)
  }

  getFilesByIds(ids: string[]): UppyFile<M, B>[] {
    return ids.map((id) => this.getFile(id))
  }

  getObjectOfFilesPerState(): {
    newFiles: UppyFile<M, B>[]
    startedFiles: UppyFile<M, B>[]
    uploadStartedFiles: UppyFile<M, B>[]
    pausedFiles: UppyFile<M, B>[]
    completeFiles: UppyFile<M, B>[]
    erroredFiles: UppyFile<M, B>[]
    inProgressFiles: UppyFile<M, B>[]
    inProgressNotPausedFiles: UppyFile<M, B>[]
    processingFiles: UppyFile<M, B>[]
    isUploadStarted: boolean
    isAllComplete: boolean
    isAllErrored: boolean
    isAllPaused: boolean
    isUploadInProgress: boolean
    isSomeGhost: boolean
  } {
    const { files: filesObject, totalProgress, error } = this.getState()
    const files = Object.values(filesObject)

    const inProgressFiles: UppyFile<M, B>[] = []
    const newFiles: UppyFile<M, B>[] = []
    const startedFiles: UppyFile<M, B>[] = []
    const uploadStartedFiles: UppyFile<M, B>[] = []
    const pausedFiles: UppyFile<M, B>[] = []
    const completeFiles: UppyFile<M, B>[] = []
    const erroredFiles: UppyFile<M, B>[] = []
    const inProgressNotPausedFiles: UppyFile<M, B>[] = []
    const processingFiles: UppyFile<M, B>[] = []

    for (const file of files) {
      const { progress } = file

      if (!progress.uploadComplete && progress.uploadStarted) {
        inProgressFiles.push(file)
        if (!file.isPaused) {
          inProgressNotPausedFiles.push(file)
        }
      }
      if (!progress.uploadStarted) {
        newFiles.push(file)
      }
      if (
        progress.uploadStarted ||
        progress.preprocess ||
        progress.postprocess
      ) {
        startedFiles.push(file)
      }
      if (progress.uploadStarted) {
        uploadStartedFiles.push(file)
      }
      if (file.isPaused) {
        pausedFiles.push(file)
      }
      if (progress.uploadComplete) {
        completeFiles.push(file)
      }
      if (file.error) {
        erroredFiles.push(file)
      }
      if (progress.preprocess || progress.postprocess) {
        processingFiles.push(file)
      }
    }

    return {
      newFiles,
      startedFiles,
      uploadStartedFiles,
      pausedFiles,
      completeFiles,
      erroredFiles,
      inProgressFiles,
      inProgressNotPausedFiles,
      processingFiles,

      isUploadStarted: uploadStartedFiles.length > 0,
      isAllComplete:
        totalProgress === 100 &&
        completeFiles.length === files.length &&
        processingFiles.length === 0,
      isAllErrored: !!error && erroredFiles.length === files.length,
      isAllPaused:
        inProgressFiles.length !== 0 &&
        pausedFiles.length === inProgressFiles.length,
      isUploadInProgress: inProgressFiles.length > 0,
      isSomeGhost: files.some((file) => file.isGhost),
    }
  }

  // NetworkError's message is fixed English; its original stays in the logs.
  // Only the default message is replaced: a wrapper ("Could not post <url>")
  // or a message an onError callback rewrote is shown as it is.
  #userFacingMessage(error: { message: string; isNetworkError?: boolean }) {
    return error.isNetworkError && error.message === NETWORK_ERROR_MESSAGE
      ? this.i18n('networkError')
      : error.message
  }

  #informAndEmit(
    errors: {
      name: string
      message: string
      isUserFacing?: boolean
      details?: string
      isRestriction?: boolean
      file?: UppyFile<M, B>
    }[],
  ): void {
    for (const error of errors) {
      if (error.isRestriction) {
        this.emit(
          'restriction-failed',
          error.file,
          error as RestrictionError<M, B>,
        )
      } else {
        this.emit('error', error, error.file)
      }
      this.log(error, 'warning')
    }

    const userFacingErrors = errors.filter((error) => error.isUserFacing)

    // don't flood the user: only show the first 4 toasts
    const maxNumToShow = 4
    const firstErrors = userFacingErrors.slice(0, maxNumToShow)
    const additionalErrors = userFacingErrors.slice(maxNumToShow)
    for (const { message, details = '' } of firstErrors) {
      this.info({ message, details }, 'error', this.opts.infoTimeout)
    }

    if (additionalErrors.length > 0) {
      this.info({
        message: this.i18n('additionalRestrictionsFailed', {
          count: additionalErrors.length,
        }),
      })
    }
  }

  validateRestrictions(
    file: ValidateableFile<M, B>,
    files: ValidateableFile<M, B>[] = this.getFiles(),
  ): RestrictionError<M, B> | null {
    try {
      this.#restricter.validate(files, [file])
    } catch (err) {
      return err as any
    }
    return null
  }

  validateSingleFile(file: ValidateableFile<M, B>): string | null {
    try {
      this.#restricter.validateSingleFile(file)
    } catch (err) {
      return getErrorMessage(err)
    }
    return null
  }

  validateAggregateRestrictions(
    files: ValidateableFile<M, B>[],
  ): string | null {
    const existingFiles = this.getFiles()
    try {
      this.#restricter.validateAggregateRestrictions(existingFiles, files)
    } catch (err) {
      return getErrorMessage(err)
    }
    return null
  }

  #checkRequiredMetaFieldsOnFile(file: UppyFile<M, B>): boolean {
    const { missingFields, error } =
      this.#restricter.getMissingRequiredMetaFields(file)

    if (missingFields.length > 0) {
      this.setFileState(file.id, {
        missingRequiredMetaFields: missingFields,
        error: error.message,
      })
      this.log(error.message)
      this.emit('restriction-failed', file, error)
      return false
    }
    if (missingFields.length === 0 && file.missingRequiredMetaFields) {
      this.setFileState(file.id, {
        missingRequiredMetaFields: [],
      })
    }
    return true
  }

  #checkRequiredMetaFields(files: State<M, B>['files']): boolean {
    let success = true
    for (const file of Object.values(files)) {
      if (!this.#checkRequiredMetaFieldsOnFile(file)) {
        success = false
      }
    }
    return success
  }

  #assertNewUploadAllowed(file?: UppyFile<M, B>): void {
    const { allowNewUpload } = this.getState()

    if (allowNewUpload === false) {
      const error = new RestrictionError<M, B>(
        this.i18n('noMoreFilesAllowed'),
        {
          file,
        },
      )
      this.#informAndEmit([error])
      throw error
    }
  }

  checkIfFileAlreadyExists(fileID: string): boolean {
    const { files } = this.getState()

    if (files[fileID] && !files[fileID].isGhost) {
      return true
    }
    return false
  }

  /**
   * Create a file state object based on user-provided `addFile()` options.
   */
  #transformFile(
    fileDescriptorOrFile: File | MinimalRequiredUppyFile<M, B>,
  ): UppyFile<M, B> {
    // Uppy expects files in { name, type, size, data } format.
    // If the actual File object is passed from input[type=file] or drag-drop,
    // we normalize it to match Uppy file object
    const file =
      fileDescriptorOrFile instanceof File
        ? ({
            name: fileDescriptorOrFile.name,
            type: fileDescriptorOrFile.type,
            size: fileDescriptorOrFile.size,
            data: fileDescriptorOrFile,
            meta: {},
            isRemote: false,
            source: undefined,
            preview: undefined,
          } as const)
        : (fileDescriptorOrFile as MinimalRequiredUppyFile<M, B> &
            (
              | Pick<LocalUppyFile<M, B>, 'isRemote' | 'data'>
              | Pick<RemoteUppyFile<M, B>, 'isRemote' | 'remote' | 'data'>
            ))

    const fileType = getFileType(file)
    const fileName = getFileName(fileType, file)
    const fileExtension = getFileNameAndExtension(fileName).extension
    const id = getSafeFileId(file, this.getID())

    const meta = {
      ...file.meta,
      name: fileName,
      type: fileType,
    }

    // `null` means the size is unknown.
    const size = Number.isFinite(file.data.size) ? file.data.size : null

    return {
      source: file.source || '',
      id,
      name: fileName,
      extension: fileExtension || '',
      meta: {
        ...this.getState().meta,
        ...meta,
      },
      type: fileType,
      progress: {
        percentage: 0,
        bytesUploaded: false,
        bytesTotal: size,
        uploadComplete: false,
        uploadStarted: null,
      },
      size,
      isGhost: false,
      ...(file.isRemote
        ? {
            isRemote: true,
            remote: file.remote,
            data: file.data,
          }
        : {
            isRemote: false,
            data: file.data,
          }),
      preview: file.preview,
    }
  }

  // Schedule an upload if `autoProceed` is enabled.
  #startIfAutoProceed(): void {
    if (this.opts.autoProceed && !this.scheduledAutoProceed) {
      this.scheduledAutoProceed = setTimeout(() => {
        this.scheduledAutoProceed = null
        this.upload().catch((err) => {
          if (!isRestrictionError(err)) {
            this.log(err.stack || err.message || err)
          }
        })
      }, 4)
    }
  }

  #checkAndUpdateFileState(
    filesToAdd: (File | MinimalRequiredUppyFile<M, B>)[],
  ): {
    nextFilesState: State<M, B>['files']
    validFilesToAdd: UppyFile<M, B>[]
    errors: RestrictionError<M, B>[]
    filesToReplace: UppyFile<M, B>[]
    singleFile: boolean
  } {
    let { files: existingFiles } = this.getState()

    // create a copy of the files object only once
    let nextFilesState = { ...existingFiles }
    const validFilesToAdd: UppyFile<M, B>[] = []
    const errors: RestrictionError<M, B>[] = []

    for (const fileToAdd of filesToAdd) {
      try {
        let newFile = this.#transformFile(fileToAdd)

        this.#assertNewUploadAllowed(newFile)

        // If a file has been recovered (Golden Retriever), but we were unable to recover its data (probably too large),
        // users are asked to re-select these half-recovered files and then this method will be called again.
        // In order to keep the progress, meta and everything else, we keep the existing file,
        // but we replace `data`, and we remove `isGhost`, because the file is no longer a ghost now
        const existingFile = existingFiles[newFile.id]
        const isGhost = existingFile?.isGhost
        if (isGhost && !newFile.isRemote) {
          if (newFile.data == null) throw new Error('File data is missing')
          newFile = {
            ...existingFile,
            isGhost: false,
            data: newFile.data,
          }
          this.log(
            `Replaced the blob in the restored ghost file: ${newFile.name}, ${newFile.id}`,
          )
        }

        let onBeforeFileAddedResult: ReturnType<
          typeof this.opts.onBeforeFileAdded
        >
        try {
          onBeforeFileAddedResult = this.opts.onBeforeFileAdded(
            newFile,
            nextFilesState,
          )
        } finally {
          // onBeforeFileAdded may have called setState, even if it then threw; if
          // so, rebuild from its state plus this batch, so files the hook removed or
          // changed are not restored. Only rebuild when state.files actually
          // changed, to keep this loop linear.
          const filesAfterHook = this.getState().files
          if (filesAfterHook !== existingFiles) {
            existingFiles = filesAfterHook
            nextFilesState = { ...existingFiles }
            for (const file of validFilesToAdd) nextFilesState[file.id] = file
          }
        }

        if (
          !onBeforeFileAddedResult &&
          this.checkIfFileAlreadyExists(newFile.id)
        ) {
          throw new RestrictionError(
            this.i18n('noDuplicates', {
              fileName: newFile.name ?? this.i18n('unnamed'),
            }),
            { file: newFile },
          )
        }

        // Pass through reselected files from Golden Retriever: the default hook returns
        // `false` for them, as for any file that is already there. With `singleFile` it
        // does not, so there a `false` is always the developer's refusal.
        if (
          onBeforeFileAddedResult === false &&
          (!isGhost || this.opts.singleFile)
        ) {
          // Don’t show UI info for this error, as it should be done by the developer
          throw new RestrictionError(
            'Cannot add the file because onBeforeFileAdded returned false.',
            { isUserFacing: false, file: newFile },
          )
        } else if (
          typeof onBeforeFileAddedResult === 'object' &&
          onBeforeFileAddedResult !== null
        ) {
          newFile = onBeforeFileAddedResult
        }

        this.#restricter.validateSingleFile(newFile)

        // need to add it to the new local state immediately, so we can use the state to validate the next files too
        nextFilesState[newFile.id] = newFile
        validFilesToAdd.push(newFile)
      } catch (err) {
        errors.push(err as any)
      }
    }

    let filesToReplace: UppyFile<M, B>[] = []
    // the files that end up in state: one per id, the last one given
    let addingFiles = validFilesToAdd
    // read after the hooks have run: they may have changed the options or started an upload
    const singleFile = this.opts.singleFile === true
    try {
      const currentFiles = Object.values(existingFiles)
      if (singleFile) {
        // count ids, not descriptors: the same file given twice is one file
        addingFiles = [
          ...new Map(validFilesToAdd.map((f) => [f.id, f])).values(),
        ]

        // Picking the current file again replaces it like any other file would,
        // but not while it is uploading: the upload would finish for the wrong bytes.
        const current =
          addingFiles.length === 1
            ? existingFiles[addingFiles[0].id]
            : undefined
        if (
          current &&
          !current.isGhost &&
          Object.values(this.getState().currentUploads).some((upload) =>
            upload.fileIDs.includes(current.id),
          )
        ) {
          throw new RestrictionError(
            this.i18n('noDuplicates', {
              fileName: current.name ?? this.i18n('unnamed'),
            }),
            { file: addingFiles[0] },
          )
        }
      }

      filesToReplace = this.#restricter.getFilesToReplace(
        currentFiles,
        addingFiles,
      )
      const replaceBlockedError = this.#getReplaceBlockedError(filesToReplace)
      if (replaceBlockedError) throw replaceBlockedError

      // need to run this separately because it's much more slow, so if we run it inside the for-loop it will be very slow
      // when many files are added
      this.#restricter.validateAggregateRestrictions(currentFiles, addingFiles)
    } catch (err) {
      errors.push(err as any)

      // If we have any aggregate error, don't allow adding this batch
      return {
        nextFilesState: existingFiles,
        validFilesToAdd: [],
        errors,
        filesToReplace: [],
        singleFile,
      }
    }

    // a replaced file that was picked again keeps its id, now for the new file
    const addedIDs = new Set(addingFiles.map((f) => f.id))
    for (const file of filesToReplace) {
      if (!addedIDs.has(file.id)) delete nextFilesState[file.id]
    }
    return {
      nextFilesState,
      validFilesToAdd: addingFiles,
      errors,
      filesToReplace,
      singleFile,
    }
  }

  /**
   * A file whose upload cannot be cancelled on its own cannot be replaced
   * while that upload is running.
   */
  #getReplaceBlockedError(
    filesToReplace: UppyFile<M, B>[],
  ): RestrictionError<M, B> | null {
    if (filesToReplace.length === 0) return null
    const { capabilities, currentUploads } = this.getState()
    if (capabilities.individualCancellation) return null
    const uploadingIDs = new Set(
      Object.values(currentUploads).flatMap((upload) => upload.fileIDs),
    )
    if (!filesToReplace.some((f) => uploadingIDs.has(f.id))) return null
    return new RestrictionError(
      this.i18n('youCanOnlyUploadX', { smart_count: 1 }),
    )
  }

  /**
   * Commits the added files, and the removal of the files they replace, as
   * one state update, then emits `file-removed` for the replaced files.
   */
  #commitAddedFiles(
    nextFilesState: State<M, B>['files'],
    filesToReplace: UppyFile<M, B>[],
  ): void {
    if (filesToReplace.length === 0) {
      this.setState({ files: nextFilesState })
      return
    }
    const { stateUpdate, removedFiles } = this.#getStateWithoutFiles(
      filesToReplace.map((f) => f.id),
    )
    // adding was allowed when this call started; a lock taken since (a hook that started an upload) must hold
    delete stateUpdate.allowNewUpload
    this.setState({ ...stateUpdate, files: nextFilesState })
    this.#emitFilesRemoved(removedFiles)
  }

  /**
   * Add a new file to `state.files`. Runs `onBeforeFileAdded`, guesses the
   * file type, checks the file against restrictions, and starts an upload if
   * `autoProceed === true`.
   *
   * Emits `file-added` and `files-added` with a single-element array. Throws
   * on the first error, including restriction errors. Use `addFiles` for
   * multi-file adds — see its documentation for batch semantics.
   */
  addFile(file: File | MinimalRequiredUppyFile<M, B>): UppyFile<M, B>['id'] {
    const { nextFilesState, validFilesToAdd, errors, filesToReplace } =
      this.#checkAndUpdateFileState([file])

    const restrictionErrors = errors.filter((error) => error.isRestriction)
    this.#informAndEmit(restrictionErrors)

    if (errors.length > 0) throw errors[0]

    this.#commitAddedFiles(nextFilesState, filesToReplace)

    const [firstValidFileToAdd] = validFilesToAdd

    this.emit('file-added', firstValidFileToAdd)
    this.emit('files-added', validFilesToAdd)
    this.log(
      `Added file: ${firstValidFileToAdd.name}, ${firstValidFileToAdd.id}, mime type: ${firstValidFileToAdd.type}`,
    )

    this.#startIfAutoProceed()

    return firstValidFileToAdd.id
  }

  /**
   * Add multiple files to `state.files`.
   *
   * Emits `file-added` per accepted file and `files-added` once for the batch.
   * Restriction failures emit `restriction-failed` and show an info message
   * without throwing — valid files in the same batch are still added. Any
   * non-restriction error (for example, an exception from `onBeforeFileAdded`)
   * is aggregated into an `AggregateError` (with `.errors`) and thrown
   * *before* state is updated — when this happens, no files from the batch
   * are added and `files-added` is not emitted.
   *
   * Prefer this over calling `addFile` in a loop when adding multiple files:
   * batch listeners on `files-added` fire exactly once, and restriction
   * failures on individual files do not abort the batch. Non-restriction
   * errors still abort the batch before any files are added.
   */
  addFiles(fileDescriptors: MinimalRequiredUppyFile<M, B>[]): void {
    const {
      nextFilesState,
      validFilesToAdd,
      errors,
      filesToReplace,
      singleFile,
    } = this.#checkAndUpdateFileState(fileDescriptors)

    const restrictionErrors = errors.filter((error) => error.isRestriction)

    // With `singleFile`, rejected files are reported once the accepted one is fully added,
    // so a `restriction-failed` listener cannot act between choosing the file to replace
    // and replacing it. Otherwise the order is as it always was: report, then add.
    const reportRejectionsLast =
      singleFile &&
      validFilesToAdd.length > 0 &&
      errors.every((error) => error.isRestriction)
    if (!reportRejectionsLast) this.#informAndEmit(restrictionErrors)

    const nonRestrictionErrors = errors.filter((error) => !error.isRestriction)

    if (nonRestrictionErrors.length > 0) {
      let message = 'Multiple errors occurred while adding files:\n'
      for (const subError of nonRestrictionErrors) {
        message += `\n * ${subError.message}`
      }

      this.info(
        {
          message: this.i18n('addBulkFilesFailed', {
            smart_count: nonRestrictionErrors.length,
          }),
          details: message,
        },
        'error',
        this.opts.infoTimeout,
      )

      if (typeof AggregateError === 'function') {
        throw new AggregateError(nonRestrictionErrors, message)
      } else {
        const err = new Error(message)
        // @ts-expect-error fallback when AggregateError is not available
        err.errors = nonRestrictionErrors
        throw err
      }
    }

    // OK, we haven't thrown an error, we can start updating state and emitting events now:

    this.#commitAddedFiles(nextFilesState, filesToReplace)

    for (const file of validFilesToAdd) {
      this.emit('file-added', file)
    }

    this.emit('files-added', validFilesToAdd)

    if (validFilesToAdd.length > 5) {
      this.log(`Added batch of ${validFilesToAdd.length} files`)
    } else {
      for (const file of Object.values(validFilesToAdd)) {
        this.log(
          `Added file: ${file.name}\n id: ${file.id}\n type: ${file.type}`,
        )
      }
    }

    // after the rejections, so that a `restriction-failed` listener can still turn auto-proceed off
    if (reportRejectionsLast) this.#informAndEmit(restrictionErrors)

    if (validFilesToAdd.length > 0) {
      this.#startIfAutoProceed()
    }
  }

  #getStateWithoutFiles(fileIDs: string[]): {
    stateUpdate: Partial<State<M, B>>
    removedFiles: Record<string, UppyFile<M, B>>
  } {
    const { files, currentUploads } = this.getState()
    const updatedFiles = { ...files }
    const updatedUploads = { ...currentUploads }

    const removedFiles = Object.create(null)
    for (const fileID of fileIDs) {
      if (files[fileID]) {
        removedFiles[fileID] = files[fileID]
        delete updatedFiles[fileID]
      }
    }

    // Remove files from the `fileIDs` list in each upload.
    function fileIsNotRemoved(uploadFileID: string): boolean {
      return removedFiles[uploadFileID] === undefined
    }

    for (const uploadID of Object.keys(updatedUploads)) {
      const newFileIDs =
        currentUploads[uploadID].fileIDs.filter(fileIsNotRemoved)

      // Remove the upload if no files are associated with it anymore.
      if (newFileIDs.length === 0) {
        delete updatedUploads[uploadID]
        continue
      }

      const { capabilities } = this.getState()
      if (
        newFileIDs.length !== currentUploads[uploadID].fileIDs.length &&
        !capabilities.individualCancellation
      ) {
        throw new Error(
          'The installed uploader plugin does not allow removing files during an upload.',
        )
      }

      updatedUploads[uploadID] = {
        ...currentUploads[uploadID],
        fileIDs: newFileIDs,
      }
    }

    const stateUpdate: Partial<State<M, B>> = {
      currentUploads: updatedUploads,
      files: updatedFiles,
    }

    // If all files were removed - allow new uploads,
    // and clear recoveredState
    if (Object.keys(updatedFiles).length === 0) {
      stateUpdate.allowNewUpload = true
      stateUpdate.error = null
      stateUpdate.recoveredState = null
    }

    return { stateUpdate, removedFiles }
  }

  #emitFilesRemoved(removedFiles: Record<string, UppyFile<M, B>>): void {
    this.#updateTotalProgressThrottled()

    const removedFileIDs = Object.keys(removedFiles)
    for (const fileID of removedFileIDs) {
      this.emit('file-removed', removedFiles[fileID])
    }

    if (removedFileIDs.length > 5) {
      this.log(`Removed ${removedFileIDs.length} files`)
    } else {
      this.log(`Removed files: ${removedFileIDs.join(', ')}`)
    }
  }

  removeFiles(fileIDs: string[]): void {
    const { stateUpdate, removedFiles } = this.#getStateWithoutFiles(fileIDs)
    this.setState(stateUpdate)
    this.#emitFilesRemoved(removedFiles)
  }

  removeFile(fileID: string): void {
    this.removeFiles([fileID])
  }

  pauseResume(fileID: string): boolean | undefined {
    if (
      !this.getState().capabilities.resumableUploads ||
      this.getFile(fileID).progress.uploadComplete
    ) {
      return undefined
    }

    const file = this.getFile(fileID)
    const wasPaused = file.isPaused || false
    const isPaused = !wasPaused

    this.setFileState(fileID, {
      isPaused,
    })

    this.emit('upload-pause', file, isPaused)

    return isPaused
  }

  pauseAll(): void {
    const updatedFiles = { ...this.getState().files }
    const inProgressUpdatedFiles = Object.keys(updatedFiles).filter((file) => {
      return (
        !updatedFiles[file].progress.uploadComplete &&
        updatedFiles[file].progress.uploadStarted
      )
    })

    for (const file of inProgressUpdatedFiles) {
      const updatedFile = { ...updatedFiles[file], isPaused: true }
      updatedFiles[file] = updatedFile
    }

    this.setState({ files: updatedFiles })
    this.emit('pause-all')
  }

  resumeAll(): void {
    const updatedFiles = { ...this.getState().files }
    const inProgressUpdatedFiles = Object.keys(updatedFiles).filter((file) => {
      return (
        !updatedFiles[file].progress.uploadComplete &&
        updatedFiles[file].progress.uploadStarted
      )
    })

    for (const file of inProgressUpdatedFiles) {
      const updatedFile = {
        ...updatedFiles[file],
        isPaused: false,
        error: null,
      }
      updatedFiles[file] = updatedFile
    }
    this.setState({ files: updatedFiles })

    this.emit('resume-all')
  }

  #getFilesToRetry() {
    const { files } = this.getState()
    return Object.keys(files).filter((fileId) => {
      const file = files[fileId]
      // Only retry files that have errors AND don't have missing required metadata
      return (
        file.error &&
        (!file.missingRequiredMetaFields ||
          file.missingRequiredMetaFields.length === 0)
      )
    })
  }

  #doRetryAll(
    onDone?: (result: UploadResult<M, B>) => void,
  ): Promisable<UploadResult<M, B> | undefined> {
    const filesToRetry = this.#getFilesToRetry()

    const updatedFiles = { ...this.getState().files }
    for (const fileID of filesToRetry) {
      updatedFiles[fileID] = {
        ...updatedFiles[fileID],
        isPaused: false,
        error: null,
      }
    }

    this.setState({
      files: updatedFiles,
      error: null,
    })

    this.emit('retry-all', this.getFilesByIds(filesToRetry))

    if (filesToRetry.length === 0) {
      const result = { successful: [], failed: [] }
      // Nothing ran, so this does not end a session again.
      this.#abandonedResults.add(result)
      onDone?.(result)
      return result
    }

    const uploadID = this.#createUpload(filesToRetry, {
      forceAllowNewUpload: true, // create new upload even if allowNewUpload: false
    })
    return this.#runUpload(uploadID, onDone, this.#retryFailed)
  }

  /**
   * Reports a retry whose pre- or postprocessing or upload step threw: emits
   * `error` like `upload()`, so listeners waiting for the retry hear it ended.
   */
  #retryFailed = (error: Error): void => {
    this.#informAndEmit([error])
  }

  async retryAll(): Promise<UploadResult<M, B> | undefined> {
    return await this.#doRetryAll(this.#emitComplete)
  }

  #emitComplete = (result: UploadResult<M, B>): void => {
    this.emit('complete', result)
  }

  /** Results of uploads that were cancelled or superseded before they ended. */
  #abandonedResults = new WeakSet<UploadResult<M, B>>()

  /**
   * Whether this upload result ends the upload session with every file
   * uploaded. `complete` fires per upload, so a single-file retry can complete
   * while other uploads still run.
   *
   * @experimental Added for Dashboard's `closeAfterFinish` and Form's
   * `submitOnSuccess`: it may change incompatibly, also in minor releases.
   */
  isUploadSessionComplete(result: UploadResult<M, B>): boolean {
    const uploaded = new Set(result.successful?.map((file) => file.id))
    return (
      !result.failed?.length &&
      !this.#abandonedResults.has(result) &&
      Object.keys(this.getState().currentUploads).length === 0 &&
      this.getFiles().every(
        (file) =>
          // An uploader may resolve without emitting upload-success.
          (file.progress.uploadComplete || uploaded.has(file.id)) &&
          !file.error &&
          !file.progress.postprocess,
      )
    )
  }

  cancelAll(): void {
    this.emit('cancel-all')

    const { files } = this.getState()

    const fileIDs = Object.keys(files)
    if (fileIDs.length) {
      this.removeFiles(fileIDs)
    }

    // Also ends uploads started with no files, which removing files does not.
    this.setState({ ...defaultUploadState, currentUploads: {} })
  }

  /**
   * Retry a specific file that has errored.
   */
  retryUpload(fileID: string): Promise<UploadResult<M, B> | undefined> {
    this.setFileState(fileID, {
      error: null,
      isPaused: false,
    })

    this.emit('upload-retry', this.getFile(fileID))

    const uploadID = this.#createUpload([fileID], {
      forceAllowNewUpload: true, // create new upload even if allowNewUpload: false
    })
    // Not async, so setup errors above (e.g. an unknown file ID) stay synchronous.
    return this.#runUpload(uploadID, this.#emitComplete, this.#retryFailed)
  }

  logout(): void {
    this.iteratePlugins((plugin) => {
      ;(plugin as UnknownProviderPlugin<M, B>).provider?.logout?.()
    })
  }

  #handleUploadProgress = (
    file: UppyFile<M, B> | undefined,
    progress: FileProgressStarted,
  ) => {
    const fileInState = file ? this.getFile(file.id) : undefined
    if (file == null || !fileInState) {
      this.log(
        `Not setting progress for a file that has been removed: ${file?.id}`,
      )
      return
    }

    if (fileInState.progress.percentage === 100) {
      this.log(
        `Not setting progress for a file that has been already uploaded: ${file.id}`,
      )
      return
    }

    const newProgress = {
      bytesTotal: progress.bytesTotal,
      // bytesTotal may be null or zero; in that case we can't divide by it
      percentage:
        progress.bytesTotal != null &&
        Number.isFinite(progress.bytesTotal) &&
        progress.bytesTotal > 0
          ? Math.round((progress.bytesUploaded / progress.bytesTotal) * 100)
          : undefined,
    }

    if (fileInState.progress.uploadStarted != null) {
      this.setFileState(file.id, {
        progress: {
          ...fileInState.progress,
          ...newProgress,
          bytesUploaded: progress.bytesUploaded,
        },
      })
    } else {
      this.setFileState(file.id, {
        progress: {
          ...fileInState.progress,
          ...newProgress,
        },
      })
    }

    this.#updateTotalProgressThrottled()
  }

  #updateTotalProgress() {
    const totalProgress = this.#calculateTotalProgress()
    let totalProgressPercent: number | null = null
    if (totalProgress != null) {
      totalProgressPercent = Math.round(totalProgress * 100)
      if (totalProgressPercent > 100) totalProgressPercent = 100
      else if (totalProgressPercent < 0) totalProgressPercent = 0
    }

    this.emit('progress', totalProgressPercent ?? 0)
    this.setState({
      totalProgress: totalProgressPercent ?? 0,
    })
  }

  // ___Why throttle at 500ms?
  //    - We must throttle at >250ms for superfocus in Dashboard to work well
  //    (because animation takes 0.25s, and we want to wait for all animations to be over before refocusing).
  //    [Practical Check]: if thottle is at 100ms, then if you are uploading a file,
  //    and click 'ADD MORE FILES', - focus won't activate in Firefox.
  //    - We must throttle at around >500ms to avoid performance lags.
  //    [Practical Check] Firefox, try to upload a big file for a prolonged period of time. Laptop will start to heat up.
  #updateTotalProgressThrottled = throttle(
    () => this.#updateTotalProgress(),
    500,
    { leading: true, trailing: true },
  );

  [Symbol.for('uppy test: updateTotalProgress')]() {
    return this.#updateTotalProgress()
  }

  #calculateTotalProgress() {
    // calculate total progress, using the number of files currently uploading,
    // between 0 and 1 and sum of individual progress of each file
    const files = this.getFiles()

    // note: also includes files that have completed uploading:
    const filesInProgress = files.filter((file) => {
      return (
        file.progress.uploadStarted ||
        file.progress.preprocess ||
        file.progress.postprocess
      )
    })

    if (filesInProgress.length === 0) {
      return 0
    }

    if (filesInProgress.every((file) => file.progress.uploadComplete)) {
      // If every uploading file is complete, and we're still getting progress, it probably means
      // there's a bug somewhere in some progress reporting code (maybe not even our code)
      // and we're still getting progress, so let's just assume it means a 100% progress
      return 1
    }

    const isSizedFile = (file: UppyFile<M, B>) =>
      file.progress.bytesTotal != null && file.progress.bytesTotal !== 0

    const sizedFilesInProgress = filesInProgress.filter(isSizedFile)
    const unsizedFilesInProgress = filesInProgress.filter(
      (file) => !isSizedFile(file),
    )

    if (
      sizedFilesInProgress.every((file) => file.progress.uploadComplete) &&
      unsizedFilesInProgress.length > 0 &&
      !unsizedFilesInProgress.every((file) => file.progress.uploadComplete)
    ) {
      // we are done with uploading all files of known size, however
      // there is at least one file with unknown size still uploading,
      // and we cannot say anything about their progress
      // In any case, return null because it doesn't make any sense to show a progress
      return null
    }

    const totalFilesSize = sizedFilesInProgress.reduce(
      (acc, file) => acc + (file.progress.bytesTotal ?? 0),
      0,
    )

    const totalUploadedSize = sizedFilesInProgress.reduce(
      (acc, file) => acc + (file.progress.bytesUploaded || 0),
      0,
    )

    return totalFilesSize === 0 ? 0 : totalUploadedSize / totalFilesSize
  }

  /**
   * Registers listeners for all global actions, like:
   * `error`, `file-removed`, `upload-progress`
   */
  #addListeners(): void {
    // Type inference only works for inline functions so we have to type it again
    const errorHandler: UppyEventMap<M, B>['error'] = (
      error,
      file,
      response,
    ) => {
      let errorMsg = this.#userFacingMessage(error) || 'Unknown error'
      if (error.details) {
        errorMsg += ` ${error.details}`
      }

      this.setState({ error: errorMsg })

      if (file != null && file.id in this.getState().files) {
        this.setFileState(file.id, {
          error: errorMsg,
          response,
        })
      }
    }

    this.on('error', errorHandler)

    this.on('upload-error', (file, error, response) => {
      errorHandler(error, file, response)

      if (typeof error === 'object' && error.message) {
        this.log(error.message, 'error')
        const newError = new Error(
          this.i18n('failedToUpload', { file: file?.name ?? '' }),
        ) as any // we may want a new custom error here
        newError.isUserFacing = true // todo maybe don't do this with all errors?
        newError.details = this.#userFacingMessage(error)
        if (error.details) {
          newError.details += ` ${error.details}`
        }
        this.#informAndEmit([newError])
      } else {
        this.#informAndEmit([error])
      }
    })

    let uploadStalledWarningRecentlyEmitted: ReturnType<
      typeof setTimeout
    > | null = null
    this.on('upload-stalled', (error, files) => {
      const { message } = error
      const details = files.map((file) => file.meta.name).join(', ')
      if (!uploadStalledWarningRecentlyEmitted) {
        this.info({ message, details }, 'warning', this.opts.infoTimeout)
        uploadStalledWarningRecentlyEmitted = setTimeout(() => {
          uploadStalledWarningRecentlyEmitted = null
        }, this.opts.infoTimeout)
      }
      this.log(`${message} ${details}`.trim(), 'warning')
    })

    this.on('upload', () => {
      this.setState({ error: null })
    })

    const onUploadStarted = (files: UppyFile<M, B>[]): void => {
      const filesFiltered = files.filter((file) => {
        const exists = file != null && this.getFile(file.id)
        if (!exists)
          this.log(
            `Not setting progress for a file that has been removed: ${file?.id}`,
          )
        return exists
      })

      const filesState = Object.fromEntries(
        filesFiltered.map((file) => [
          file.id,
          {
            progress: {
              uploadStarted: Date.now(),
              uploadComplete: false,
              bytesUploaded: 0,
              bytesTotal: file.size,
            } satisfies FileProgressStarted,
          },
        ]),
      )

      this.patchFilesState(filesState)
    }

    this.on('upload-start', onUploadStarted)

    this.on('upload-progress', this.#handleUploadProgress)

    this.on('upload-success', (file, uploadResp) => {
      if (file == null || !this.getFile(file.id)) {
        this.log(
          `Not setting progress for a file that has been removed: ${file?.id}`,
        )
        return
      }

      const currentProgress = this.getFile(file.id).progress
      const needsPostProcessing = this.#postProcessors.size > 0

      this.setFileState(file.id, {
        progress: {
          ...currentProgress,
          postprocess: needsPostProcessing
            ? {
                mode: 'indeterminate',
              }
            : undefined,
          uploadComplete: true,
          ...(!needsPostProcessing && { complete: true }),
          percentage: 100,
          bytesUploaded: currentProgress.bytesTotal,
        } as FileProgressStarted,
        response: uploadResp,
        uploadURL: uploadResp.uploadURL,
        isPaused: false,
      })

      // Remote providers sometimes don't tell us the file size,
      // but we can know how many bytes we uploaded once the upload is complete.
      if (file.size == null) {
        this.setFileState(file.id, {
          size: uploadResp.bytesUploaded || currentProgress.bytesTotal,
        })
      }

      this.#updateTotalProgressThrottled()
    })

    this.on('preprocess-progress', (file, progress) => {
      if (file == null || !this.getFile(file.id)) {
        this.log(
          `Not setting progress for a file that has been removed: ${file?.id}`,
        )
        return
      }
      this.setFileState(file.id, {
        progress: { ...this.getFile(file.id).progress, preprocess: progress },
      })
    })

    this.on('preprocess-complete', (file) => {
      if (file == null || !this.getFile(file.id)) {
        this.log(
          `Not setting progress for a file that has been removed: ${file?.id}`,
        )
        return
      }
      const files = { ...this.getState().files }
      files[file.id] = {
        ...files[file.id],
        progress: { ...files[file.id].progress },
      }
      delete files[file.id].progress.preprocess

      this.setState({ files })
    })

    this.on('postprocess-progress', (file, progress) => {
      if (file == null || !this.getFile(file.id)) {
        this.log(
          `Not setting progress for a file that has been removed: ${file?.id}`,
        )
        return
      }
      this.setFileState(file.id, {
        progress: {
          ...this.getState().files[file.id].progress,
          postprocess: progress,
        },
      })
    })

    this.on('postprocess-complete', (fileIn) => {
      const file = fileIn && this.getFile(fileIn.id)
      if (file == null) {
        this.log(
          `Not setting progress for a file that has been removed: ${fileIn?.id}`,
        )
        return
      }

      const { postprocess: _deleted, ...newProgress } = file.progress

      this.patchFilesState({
        [file.id]: {
          progress: {
            ...newProgress,
            complete: true as const,
          },
        },
      })
    })

    this.on('restored', () => {
      // Files may have changed--ensure progress is still accurate.
      this.#updateTotalProgressThrottled()
    })

    // @ts-expect-error should fix itself when dashboard it typed (also this doesn't belong here)
    this.on('dashboard:file-edit-complete', (file) => {
      if (file) {
        this.#checkRequiredMetaFieldsOnFile(file)
      }
    })

    // show informer if offline
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('online', this.#updateOnlineStatus)
      window.addEventListener('offline', this.#updateOnlineStatus)
      this.#onlineStatusTimeout = setTimeout(this.#updateOnlineStatus, 3000)
    }
  }

  #onlineStatusTimeout?: ReturnType<typeof setTimeout>

  updateOnlineStatus(): void {
    const online = window.navigator.onLine ?? true
    if (!online) {
      this.emit('is-offline')
      this.info(this.i18n('noInternetConnection'), 'error', 0)
      this.wasOffline = true
    } else {
      this.emit('is-online')
      if (this.wasOffline) {
        this.emit('back-online')
        this.info(this.i18n('connectedToInternet'), 'success', 3000)
        this.wasOffline = false
      }
    }
  }

  #updateOnlineStatus = this.updateOnlineStatus.bind(this)

  getID(): string {
    return this.opts.id
  }

  /**
   * Registers a plugin with Core.
   */
  use<T extends typeof BasePlugin<any, M, B>>(
    Plugin: T,
    // We want to let the plugin decide whether `opts` is optional or not
    // so we spread the argument rather than defining `opts:` ourselves.
    ...args: OmitFirstArg<ConstructorParameters<T>>
  ): this {
    if (typeof Plugin !== 'function') {
      const msg =
        `Expected a plugin class, but got ${
          Plugin === null ? 'null' : typeof Plugin
        }.` +
        ' Please verify that the plugin was imported and spelled correctly.'
      throw new TypeError(msg)
    }

    // Instantiate
    const plugin = new Plugin(this, ...args)
    const pluginId = plugin.id

    if (!pluginId) {
      throw new Error('Your plugin must have an id')
    }

    if (!plugin.type) {
      throw new Error('Your plugin must have a type')
    }

    const existsPluginAlready = this.getPlugin(pluginId)
    if (existsPluginAlready) {
      const msg =
        `Already found a plugin named '${existsPluginAlready.id}'. ` +
        `Tried to use: '${pluginId}'.\n` +
        'Uppy plugins must have unique `id` options.'
      throw new Error(msg)
    }

    // @ts-expect-error does exist
    if (Plugin.VERSION) {
      // @ts-expect-error does exist
      this.log(`Using ${pluginId} v${Plugin.VERSION}`)
    }

    if (plugin.type in this.#plugins) {
      this.#plugins[plugin.type].push(plugin)
    } else {
      this.#plugins[plugin.type] = [plugin]
    }
    plugin.install()

    this.emit('plugin-added', plugin)

    return this
  }

  /**
   * Find one Plugin by name.
   */

  getPlugin<K extends keyof PluginTypeRegistry<M, B>>(
    id: K,
  ): PluginTypeRegistry<M, B>[K] | undefined

  getPlugin<T extends UnknownPlugin<M, B> = UnknownPlugin<M, B>>(
    id: string,
  ): T | undefined

  getPlugin(id: string): UnknownPlugin<M, B> | undefined {
    for (const plugins of Object.values(this.#plugins)) {
      const foundPlugin = plugins.find((plugin) => plugin.id === id)
      if (foundPlugin != null) {
        return foundPlugin as UnknownPlugin<M, B>
      }
    }
    return undefined
  }

  [Symbol.for('uppy test: getPlugins')](type: string): UnknownPlugin<M, B>[] {
    return this.#plugins[type]
  }

  /**
   * Iterate through all `use`d plugins.
   *
   */
  iteratePlugins(method: (plugin: UnknownPlugin<M, B>) => void): void {
    Object.values(this.#plugins).flat(1).forEach(method)
  }

  /**
   * Uninstall and remove a plugin.
   *
   * @param {object} instance The plugin instance to remove.
   */
  removePlugin(instance: UnknownPlugin<M, B>): void {
    this.log(`Removing plugin ${instance.id}`)
    this.emit('plugin-remove', instance)

    if (instance.uninstall) {
      instance.uninstall()
    }

    const list = this.#plugins[instance.type]
    // list.indexOf failed here, because Vue3 converted the plugin instance
    // to a Proxy object, which failed the strict comparison test:
    // obj !== objProxy
    const index = list.findIndex((item) => item.id === instance.id)
    if (index !== -1) {
      list.splice(index, 1)
    }

    const state = this.getState()
    const updatedState = {
      plugins: {
        ...state.plugins,
        [instance.id]: undefined,
      },
    }
    this.setState(updatedState)
  }

  /**
   * Uninstall all plugins and close down this Uppy instance.
   */
  destroy(): void {
    this.log(
      `Closing Uppy instance ${this.opts.id}: removing all files and uninstalling plugins`,
    )

    this.cancelAll()

    this.#storeUnsubscribe()

    this.iteratePlugins((plugin) => {
      this.removePlugin(plugin)
    })

    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('online', this.#updateOnlineStatus)
      window.removeEventListener('offline', this.#updateOnlineStatus)
      clearTimeout(this.#onlineStatusTimeout)
    }
  }

  declare [Symbol.dispose]: () => void

  hideInfo(): void {
    const { info } = this.getState()

    this.setState({ info: info.slice(1) })

    this.emit('info-hidden')
  }

  /**
   * Set info message in `state.info`, so that UI plugins like `Informer`
   * can display the message.
   */
  info(
    message:
      | string
      | { message: string; details?: string | Record<string, string> },
    type: LogLevel = 'info',
    duration = 3000,
  ): void {
    const isComplexMessage = typeof message === 'object'

    this.setState({
      info: [
        ...this.getState().info,
        {
          type,
          message: isComplexMessage ? message.message : message,
          details: isComplexMessage ? message.details : null,
        },
      ],
    })

    setTimeout(() => this.hideInfo(), duration)

    this.emit('info-visible')
  }

  /**
   * Passes messages to a function, provided in `opts.logger`.
   * If `opts.logger: Uppy.debugLogger` or `opts.debug: true`, logs to the browser console.
   */
  log(message: unknown, type?: 'error' | 'warning'): void {
    const { logger } = this.opts
    switch (type) {
      case 'error':
        logger.error(message)
        break
      case 'warning':
        logger.warn(message)
        break
      default:
        logger.debug(message)
        break
    }
  }

  // We need to store request clients by a unique ID, so we can share RequestClient instances across files
  // this allows us to do rate limiting and synchronous operations like refreshing provider tokens
  // example: refreshing tokens: if each file has their own requestclient,
  // we don't have any way to synchronize all requests in order to
  // - block all requests
  // - refresh the token
  // - unblock all requests and allow them to run with a the new access token
  // back when we had a requestclient per file, once an access token expired,
  // all 6 files would go ahead and refresh the token at the same time
  // (calling /refresh-token up to 6 times), which will probably fail for some providers
  #requestClientById = new Map<string, unknown>()

  registerRequestClient(id: string, client: unknown): void {
    this.#requestClientById.set(id, client)
  }

  /** @protected */
  getRequestClientForFile<Client>(file: UppyFile<M, B>): Client {
    if (!('remote' in file && file.remote))
      throw new Error(
        `Tried to get RequestClient for a non-remote file ${file.id}`,
      )
    const requestClient = this.#requestClientById.get(
      file.remote.requestClientId,
    )
    if (requestClient == null)
      throw new Error(
        `requestClientId "${file.remote.requestClientId}" not registered for file "${file.id}"`,
      )
    return requestClient as Client
  }

  /**
   * Restore an upload by its ID.
   */
  async restore(uploadID: string): Promise<UploadResult<M, B> | undefined> {
    this.log(`Core: Running restored upload "${uploadID}"`)
    return await this.#runUpload(uploadID, this.#emitComplete)
  }

  /**
   * Create an upload for a bunch of files.
   *
   */
  #createUpload(
    fileIDs: string[],
    opts: { forceAllowNewUpload?: boolean } = {},
  ): string {
    // uppy.retryAll sets this to true — when retrying we want to ignore `allowNewUpload: false`
    const { forceAllowNewUpload = false } = opts

    const { allowNewUpload, currentUploads } = this.getState()
    if (!allowNewUpload && !forceAllowNewUpload) {
      throw new Error('Cannot create a new upload: already uploading.')
    }

    const uploadID = nanoid()

    this.emit('upload', uploadID, this.getFilesByIds(fileIDs))

    // A file belongs to one upload at a time. A retried file may still be
    // listed in its earlier upload if that one is still running: move it here,
    // so only this upload reports it, and drop uploads that this leaves empty.
    const newFileIDs = new Set(fileIDs)
    const otherUploads: typeof currentUploads = {}
    for (const [id, upload] of Object.entries(currentUploads)) {
      const remaining = upload.fileIDs.filter((f) => !newFileIDs.has(f))
      if (remaining.length > 0)
        otherUploads[id] = { ...upload, fileIDs: remaining }
    }

    this.setState({
      allowNewUpload:
        this.opts.allowMultipleUploadBatches !== false &&
        this.opts.allowMultipleUploads !== false,

      currentUploads: {
        ...otherUploads,
        [uploadID]: {
          fileIDs,
          step: 0,
          result: {},
        },
      },
    })

    return uploadID
  }

  [Symbol.for('uppy test: createUpload')](...args: any[]): string {
    // @ts-expect-error https://github.com/microsoft/TypeScript/issues/47595
    return this.#createUpload(...args)
  }

  #getUpload(uploadID: string): CurrentUpload<M, B> {
    const { currentUploads } = this.getState()

    return currentUploads[uploadID]
  }

  /**
   * Add data to an upload's result object.
   */
  addResultData(uploadID: string, data: CurrentUpload<M, B>['result']): void {
    if (!this.#getUpload(uploadID)) {
      this.log(
        `Not setting result for an upload that has been removed: ${uploadID}`,
      )
      return
    }
    const { currentUploads } = this.getState()
    const currentUpload = {
      ...currentUploads[uploadID],
      result: { ...currentUploads[uploadID].result, ...data },
    }
    this.setState({
      currentUploads: { ...currentUploads, [uploadID]: currentUpload },
    })
  }

  /**
   * Remove an upload, eg. if it has been canceled or completed.
   *
   */
  #removeUpload(uploadID: string, patch?: Partial<State<M, B>>): void {
    const { [uploadID]: _deleted, ...currentUploads } =
      this.getState().currentUploads

    this.setState({
      ...patch,
      currentUploads,
    })
  }

  /**
   * Run an upload. This picks up where it left off in case the upload is being restored.
   *
   * @param onDone - Runs right after the upload leaves `currentUploads`, before
   * any other upload can finish, so `complete` listeners see what is still running.
   * @param onFail - Runs when a step throws while this upload is still running,
   * not when it was cancelled or superseded by a retry before. The files still
   * in the upload (removed or separately retried ones have left it) are marked
   * failed, so a later completion of another upload does not count them as done.
   */
  async #runUpload(
    uploadID: string,
    onDone?: (result: UploadResult<M, B>) => void,
    onFail?: (error: Error) => void,
  ): Promise<UploadResult<M, B> | undefined> {
    const getCurrentUpload = (): CurrentUpload<M, B> => {
      const { currentUploads } = this.getState()
      return currentUploads[uploadID]
    }

    let currentUpload = getCurrentUpload()
    if (!currentUpload) {
      throw new Error('Nonexistent upload')
    }

    const steps = [
      ...this.#preProcessors,
      ...this.#uploaders,
      ...this.#postProcessors,
    ]
    try {
      for (let step = currentUpload.step || 0; step < steps.length; step++) {
        const fn = steps[step]

        this.setState({
          currentUploads: {
            ...this.getState().currentUploads,
            [uploadID]: {
              ...currentUpload,
              step,
            },
          },
        })

        const { fileIDs } = currentUpload

        // TODO give this the `updatedUpload` object as its only parameter maybe?
        // Otherwise when more metadata may be added to the upload this would keep getting more parameters
        await fn(fileIDs, uploadID)

        // Update currentUpload value in case it was modified asynchronously.
        currentUpload = getCurrentUpload()
        if (!currentUpload) {
          break
        }
      }
    } catch (err) {
      const failed = getCurrentUpload()
      if (failed && onFail) {
        const error = toError(err)
        const files = { ...this.getState().files }
        for (const id of failed.fileIDs) {
          if (files[id]) files[id] = { ...files[id], error: error.message }
        }
        // In one update: listeners may remove, replace or retry these files.
        this.#removeUpload(uploadID, { files })
        onFail(error)
      } else {
        this.#removeUpload(uploadID)
      }
      throw err
    }

    // Set result data.
    if (currentUpload) {
      // Mark postprocessing step as complete if necessary; this addresses a case where we might get
      // stuck in the postprocessing UI while the upload is fully complete.
      // If the postprocessing steps do not do any work, they may not emit postprocessing events at
      // all, and never mark the postprocessing as complete. This is fine on its own but we
      // introduced code in the @uppy/core upload-success handler to prepare postprocessing progress
      // state if any postprocessors are registered. That is to avoid a "flash of completed state"
      // before the postprocessing plugins can emit events.
      //
      // So, just in case an upload with postprocessing plugins *has* completed *without* emitting
      // postprocessing completion, we do it instead.
      for (const fileID of currentUpload.fileIDs) {
        const file = this.getFile(fileID)
        if (file?.progress.postprocess) {
          this.emit('postprocess-complete', file)
        }
      }

      // A postprocess-complete listener may have cleared the upload.
      currentUpload = getCurrentUpload()
    }
    if (currentUpload) {
      const files = currentUpload.fileIDs.map((fileID) => this.getFile(fileID))
      const successful = files.filter((file) => !file.error)
      const failed = files.filter((file) => file.error)
      this.addResultData(uploadID, { successful, failed, uploadID })

      // Update currentUpload value in case it was modified asynchronously.
      currentUpload = getCurrentUpload()
    }
    // Emit completion events.
    let result: UploadResult<M, B> | undefined
    if (currentUpload) {
      result = currentUpload.result
      this.#removeUpload(uploadID)
    }
    // The `upload` listener cleared the error when this upload started. If it
    // only retried some files, others may still have failed: report them again
    // once no other upload is running. Files missing required metadata are
    // validation errors, not failed uploads, so they don't count.
    const { currentUploads, error } = this.getState()
    const [stillFailedID] = this.#getFilesToRetry()
    if (stillFailedID && !error && Object.keys(currentUploads).length === 0) {
      const stillFailed = this.getFile(stillFailedID)
      this.setState({
        error: `${this.i18n('failedToUpload', { file: stillFailed.name ?? '' })} ${stillFailed.error}`,
      })
    }
    if (result == null) {
      this.log(
        `Not setting result for an upload that has been removed: ${uploadID}`,
      )
      result = {
        successful: [],
        failed: [],
        uploadID,
      }
      this.#abandonedResults.add(result)
    }
    onDone?.(result)
    return result
  }

  /**
   * Start an upload for all the files that are not currently being uploaded.
   */
  async upload(): Promise<NonNullable<UploadResult<M, B>> | undefined> {
    if (!this.#plugins.uploader?.length) {
      this.log('No uploader type plugins are used', 'warning')
    }

    let { files } = this.getState()

    // retry any failed files from a previous upload() call
    const filesToRetry = this.#getFilesToRetry()
    if (filesToRetry.length > 0) {
      let hasNewFiles = false
      const retryResult = await this.#doRetryAll((result) => {
        hasNewFiles = this.getFiles().some(
          (file) => file.progress.uploadStarted == null,
        )
        // New files are uploaded next, and that upload reports completion.
        if (!hasNewFiles) this.#emitComplete(result)
      })

      // if no new files, make it idempotent and return
      if (!hasNewFiles) {
        return retryResult
      }
      // reload files which might have  changed after retry
      ;({ files } = this.getState())
    }

    // If no files to retry, proceed with original upload() behavior for new files
    const onBeforeUploadResult = this.opts.onBeforeUpload(files)

    if (onBeforeUploadResult === false) {
      throw new Error(
        'Not starting the upload because onBeforeUpload returned false',
      )
    }

    if (onBeforeUploadResult && typeof onBeforeUploadResult === 'object') {
      files = onBeforeUploadResult
      // Updating files in state, because uploader plugins receive file IDs,
      // and then fetch the actual file object from state
      this.setState({
        files,
      })
    }

    try {
      this.#restricter.validateMinNumberOfFiles(files)

      if (!this.#checkRequiredMetaFields(files)) {
        throw new RestrictionError(this.i18n('missingRequiredMetaField'))
      }

      const { currentUploads } = this.getState()
      // get a list of files that are currently assigned to uploads
      const currentlyUploadingFiles = Object.values(currentUploads).flatMap(
        (curr) => curr.fileIDs,
      )

      const waitingFileIDs = Object.keys(files).filter((fileID) => {
        const file = this.getFile(fileID)
        // if the file hasn't started uploading and hasn't already been assigned to an upload..
        return (
          file &&
          !file.progress.uploadStarted &&
          !currentlyUploadingFiles.includes(fileID)
        )
      })

      const uploadID = this.#createUpload(waitingFileIDs)
      return await this.#runUpload(uploadID, this.#emitComplete)
    } catch (err) {
      this.#informAndEmit([toError(err)])
      throw err
    }
  }
}

Uppy.prototype[Symbol.dispose] = Uppy.prototype.destroy

export default Uppy
