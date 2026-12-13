import type {
  AssemblyInstructionsInput,
  AssemblyStatus,
  AssemblyStatusResult,
  AssemblyStatusUpload,
} from '@transloadit/types'
import type {
  Body,
  DefinePluginOpts,
  Meta,
  PluginOpts,
  Uppy,
  UppyEventMap,
  UppyFile,
} from '@uppy/core'
import type { RemoteUppyFile } from '@uppy/core/utils'
import type { TusDetailedError, TusOpts } from '@uppy/tus'

import { BasePlugin } from '@uppy/core'
import { ErrorWithCause, RateLimitedQueue, toError } from '@uppy/core/utils'
import Tus from '@uppy/tus'

import packageJson from '../package.json' with { type: 'json' }
import Assembly from './Assembly.js'
import AssemblyWatcher from './AssemblyWatcher.js'
import Client from './Client.js'
import locale from './locale.js'

export type AssemblyResponse = AssemblyStatus & {
  progress_combined?: number
}
export type AssemblyFile = AssemblyStatusUpload
/**
 * What the Assembly actually emits on `'error'`: a plain `Error` with the
 * API's error response (or a network error) spread onto it. It is not an
 * `AssemblyError` instance, and a network failure carries none of the
 * response fields, so they are all optional.
 */
export type AssemblyStateError = Error &
  Partial<AssemblyResponse> & { assembly?: AssemblyResponse }
export type AssemblyResult = AssemblyStatusResult & { localId: string | null }
export type AssemblyParameters = AssemblyInstructionsInput

export interface AssemblyOptions {
  params?: AssemblyParameters | string | null
  fields?: Record<string, string | number> | string[] | null
  signature?: string | null
}

export type OptionsWithRestructuredFields = Omit<AssemblyOptions, 'fields'> & {
  fields: Record<string, string | number>
}

export interface TransloaditOptions<_M extends Meta, _B extends Body>
  extends PluginOpts {
  service?: string
  errorReporting?: boolean
  waitForEncoding?: boolean
  waitForMetadata?: boolean
  importFromUploadURLs?: boolean
  alwaysRunAssembly?: boolean
  limit?: number
  clientName?: string | null
  retryDelays?: number[]
  assemblyOptions?:
    | AssemblyOptions
    | (() => Promise<AssemblyOptions> | AssemblyOptions)
}

const defaultOptions = {
  service: 'https://api2.transloadit.com',
  errorReporting: true,
  waitForEncoding: false,
  waitForMetadata: false,
  alwaysRunAssembly: false,
  importFromUploadURLs: false,
  limit: 20,
  retryDelays: [7_000, 10_000, 15_000, 20_000],
  clientName: null,
} satisfies TransloaditOptions<any, any>

export type Opts<M extends Meta, B extends Body> = DefinePluginOpts<
  TransloaditOptions<M, B>,
  keyof typeof defaultOptions
>

type TransloaditState = {
  files: Record<
    string,
    { assembly: string; id: string; uploadedFile: AssemblyFile }
  >
  /**
   * Live status of the currently-active assembly. Tracks every status
   * transition (UPLOADING → EXECUTING → ...). Cleared automatically when
   * `this.assembly = undefined` (no live assembly).
   */
  assemblyStatus: AssemblyResponse | undefined
  /**
   * Snapshot of the most recent non-null status seen. Persists across the
   * gap between uploads so the UI can keep showing "your last upload's
   * result" after `assemblyStatus` clears. Overwritten by the next
   * status update routed through `#handleAssemblyStatusUpdate`.
   */
  lastAssemblyStatus: AssemblyResponse | undefined
  /**
   * The error the live assembly failed with, if any. Cleared when the next
   * assembly starts and on cancel-all.
   */
  error: AssemblyStateError | undefined
  results: Array<{
    result: AssemblyResult
    stepName: string
    id: string
    assembly: string
  }>
}

/**
 * State we want to store in Golden Retriever to be able to recover uploads.
 */
type PersistentState = {
  assemblyResponse: AssemblyResponse
}

/**
 * An Assembly in use: by the upload that got it (none yet for a restored
 * one), with the watcher that settles once the Assembly is done, and the
 * imports of its uploaded files (`importFromUploadURLs`) still running.
 */
type AssemblyUse<M extends Meta, B extends Body> = {
  assembly: Assembly
  uploadID?: string
  watcher: AssemblyWatcher<M, B>
  imports: Promise<void>[]
  importedFiles: Set<string>
  restored?: boolean
  completed?: boolean
}

declare module '@uppy/core' {
  export interface UppyEventMap<M extends Meta, B extends Body> {
    // We're also overriding the `restored` event as it is now populated with Transloadit state.
    restored: (pluginData: Record<string, PersistentState>) => void
    'restore:plugin-data-changed': (
      pluginData: Record<string, PersistentState | undefined>,
    ) => void
    'transloadit:assembly-created': (
      assembly: AssemblyResponse,
      fileIDs: string[],
    ) => void
    'transloadit:assembly-cancel': (assembly: AssemblyResponse) => void
    'transloadit:import-error': (
      assembly: AssemblyResponse,
      fileID: string,
      error: Error,
    ) => void
    'transloadit:assembly-error': (
      assembly: AssemblyResponse,
      error: Error,
    ) => void
    'transloadit:assembly-executing': (assembly: AssemblyResponse) => void
    'transloadit:assembly-cancelled': (assembly: AssemblyResponse) => void
    'transloadit:upload': (
      file: AssemblyFile,
      assembly: AssemblyResponse,
    ) => void
    'transloadit:result': (
      stepName: string,
      result: AssemblyResult,
      assembly: AssemblyResponse,
    ) => void
    'transloadit:complete': (assembly: AssemblyResponse) => void
    'transloadit:execution-progress': (details: {
      progress_combined?: number
    }) => void
  }

  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    Transloadit: Transloadit<M, B>
  }
}

declare module '@uppy/core/utils' {
  export interface LocalUppyFile<M extends Meta, B extends Body> {
    transloadit?: { assembly: string }
    tus?: TusOpts<M, B>
  }
  export interface RemoteUppyFile<M extends Meta, B extends Body> {
    transloadit?: { assembly: string }
    tus?: TusOpts<M, B>
  }
}

const sendErrorToConsole = (originalErr: Error) => (err: Error) => {
  const error = new ErrorWithCause('Failed to send error to the client', {
    cause: err,
  })
  console.error(error, originalErr)
}

function validateParams(params?: AssemblyOptions['params']): void {
  if (params == null) {
    throw new Error('Transloadit: The `params` option is required.')
  }

  let parsed: AssemblyParameters
  if (typeof params === 'string') {
    try {
      parsed = JSON.parse(params) as AssemblyParameters
    } catch (err) {
      // Tell the user that this is not an Uppy bug!
      throw new ErrorWithCause(
        'Transloadit: The `params` option is a malformed JSON string.',
        { cause: err },
      )
    }
  } else {
    parsed = params
  }

  if (!parsed.auth?.key) {
    throw new Error(
      'Transloadit: The `params.auth.key` option is required. ' +
        'You can find your Transloadit API key at https://transloadit.com/c/template-credentials',
    )
  }
}

function ensureAssemblyId(status: AssemblyResponse): string {
  if (!status.assembly_id) {
    console.warn('Assembly status is missing `assembly_id`.', status)
    throw new Error('Transloadit: Assembly status is missing `assembly_id`.')
  }
  return status.assembly_id
}

function ensureUrl(
  label: string,
  ...candidates: Array<string | undefined>
): string {
  for (const value of candidates) {
    if (typeof value === 'string' && value.length > 0) {
      return value
    }
  }
  throw new Error(`Transloadit: Assembly status is missing ${label}.`)
}

export function getAssemblyUrl(
  assembly: Pick<AssemblyResponse, 'assembly_ssl_url' | 'assembly_url'>,
): string {
  return ensureUrl(
    '`assembly_url`',
    assembly.assembly_url,
    assembly.assembly_ssl_url,
  )
}

export function getAssemblyUrlSsl(
  assembly: Pick<AssemblyResponse, 'assembly_ssl_url' | 'assembly_url'>,
): string {
  return ensureUrl(
    '`assembly_ssl_url`',
    assembly.assembly_ssl_url,
    assembly.assembly_url,
  )
}

/** Fails an upload whose plugin was removed while it was being prepared. */
class PluginRemovedError extends Error {
  constructor() {
    super('The Transloadit plugin was removed while the upload was prepared')
  }
}

const COMPANION_URL = 'https://api2.transloadit.com/companion'
// Regex matching acceptable postMessage() origins for authentication feedback from companion.
const COMPANION_ALLOWED_HOSTS = /\.transloadit\.com$/
// Regex used to check if a Companion address is run by Transloadit.
const TL_COMPANION =
  /^https:\/\/api2(?:-[\w-]+)?\.transloadit\.com\/companion\/?$/

/**
 * Upload files to Transloadit using Tus.
 */
export default class Transloadit<
  M extends Meta,
  B extends Body,
> extends BasePlugin<Opts<M, B>, M, B, TransloaditState> {
  static VERSION = packageJson.version

  static COMPANION_URL = COMPANION_URL

  static COMPANION_ALLOWED_HOSTS = COMPANION_ALLOWED_HOSTS

  #rateLimitedQueue: RateLimitedQueue

  client: Client<M, B>

  #assembly?: Assembly

  /**
   * The Assemblies in use. An upload gets one of its own (or claims one
   * restored with Golden Retriever that no upload has yet) and lets go of it
   * however it ends, so that no other upload's is touched on its account, and
   * none is left behind for the next upload to take.
   */
  #inUse = new Set<AssemblyUse<M, B>>()

  /**
   * Assemblies created during `#prepareUpload` that are still reserving files
   * (`#reserveFiles`) before entering `#inUse`. Tracked so `cancelAll()` and
   * `uninstall()` can cancel them on the server immediately rather than wait
   * for a pending reservation request to settle.
   */
  #pendingAssemblies = new Set<Assembly>()

  /**
   * Uploads interrupted by `uninstall()` while `importFromUploadURLs` still
   * had files not yet imported into their Assembly, mapped to the file IDs
   * that had already started importing.
   */
  #uninstalledImports = new Map<string, Set<string>>()

  /** Cancels an in-flight `#onRestored` status wait on `cancelAll()` / `uninstall()`. */
  #restoredCancel: (() => void) | null = null

  /** The Tus plugin instance installed by this plugin (when not importing). */
  #tusPlugin?: BasePlugin<any, M, B, any>

  completedFiles: Record<string, boolean>

  restored: Promise<void> | null = null

  /** How many times all uploads were cancelled; an attempt notes it at its start. */
  #cancels = 0

  /** Whether admission is closed by this plugin (and so may be reopened by it). */
  #closedAdmission = false

  /**
   * Attempts that have ended (failed, cancelled, nothing left) but that core
   * may not have dropped yet: they no longer hold admission closed.
   */
  #endedUploads = new Set<string>()

  /**
   * Uploads whose preparation started here. Only they hold admission closed:
   * one that core restored and nobody resumed sits in `currentUploads`
   * without ever ending.
   */
  #preparedUploads = new Set<string>()

  constructor(uppy: Uppy<M, B>, opts?: TransloaditOptions<M, B>) {
    super(uppy, { ...defaultOptions, ...opts })
    this.type = 'uploader'
    this.id = this.opts.id || 'Transloadit'

    this.defaultLocale = locale

    this.#rateLimitedQueue = new RateLimitedQueue(this.opts.limit)

    this.i18nInit()

    this.client = new Client({
      service: this.opts.service,
      client: this.#getClientVersion(),
      errorReporting: this.opts.errorReporting,
      rateLimitedQueue: this.#rateLimitedQueue,
    })
    // Contains a file IDs that have completed postprocessing before the upload
    // they belong to has entered the postprocess stage.
    this.completedFiles = Object.create(null)
  }

  #getClientVersion() {
    const list = [
      // @ts-expect-error VERSION comes from babel, TS does not understand
      `uppy-core:${this.uppy.constructor.VERSION}`,
      // @ts-expect-error VERSION comes from babel, TS does not understand
      `uppy-transloadit:${this.constructor.VERSION}`,
      `uppy-tus:${Tus.VERSION}`,
    ]

    const addPluginVersion = (pluginName: string, versionName: string) => {
      const plugin = this.uppy.getPlugin(pluginName)
      if (plugin) {
        // @ts-expect-error VERSION comes from babel, TS does not understand
        list.push(`${versionName}:${plugin.constructor.VERSION}`)
      }
    }

    if (this.opts.importFromUploadURLs) {
      addPluginVersion('XHRUpload', 'uppy-xhr-upload')
      addPluginVersion('AwsS3', 'uppy-aws-s3')
      addPluginVersion('AwsS3Multipart', 'uppy-aws-s3-multipart')
    }

    addPluginVersion('Dropbox', 'uppy-dropbox')
    addPluginVersion('Box', 'uppy-box')
    addPluginVersion('Facebook', 'uppy-facebook')
    addPluginVersion('GoogleDrive', 'uppy-google-drive')
    addPluginVersion('GoogleDrivePicker', 'uppy-google-drive-picker')
    addPluginVersion('GooglePhotosPicker', 'uppy-google-photos-picker')
    addPluginVersion('OneDrive', 'uppy-onedrive')
    addPluginVersion('Zoom', 'uppy-zoom')
    addPluginVersion('Url', 'uppy-url')

    if (this.opts.clientName != null) {
      list.push(this.opts.clientName)
    }

    return list.join(',')
  }

  /**
   * Attach metadata to files to configure the Tus plugin to upload to Transloadit.
   * Also use Transloadit's Companion
   *
   * See: https://github.com/tus/tusd/wiki/Uploading-to-Transloadit-using-tus#uploading-using-tus
   */
  #attachAssemblyMetadata(file: UppyFile<M, B>, status: AssemblyResponse) {
    // Add the metadata parameters Transloadit needs.
    const assemblyUrl = getAssemblyUrl(status)
    const tusEndpoint = ensureUrl('`tus_url`', status.tus_url)
    const assemblyId = ensureAssemblyId(status)

    const meta = {
      ...file.meta,
      // @TODO(tim-kos), can we safely bump this to assembly_ssl_url / getAssemblyUrlSsl?
      assembly_url: assemblyUrl,
      filename: file.name,
      fieldname: 'file',
    }
    // Add Assembly-specific Tus endpoint, dropping any resume URL left over
    // from a previous Assembly so a retry uploads to this new Assembly.
    const { uploadUrl: _previousUploadUrl, ...restTus } = file.tus ?? {}
    const tus = {
      ...restTus,
      endpoint: tusEndpoint,
      // Include X-Request-ID headers for better debugging.
      addRequestId: true,
    }

    // Set Companion location. We only add this, if 'file' has the attribute
    // remote, because this is the criteria to identify remote files.
    // We only replace the hostname for Transloadit's companions, so that
    // people can also self-host them while still using Transloadit for encoding.
    let remote: RemoteUppyFile<M, B>['remote'] | undefined

    if ('remote' in file && file.remote) {
      ;({ remote } = file)

      // Both ends must be Transloadit's: the status comes from whatever server
      // the Assembly was created on, and the remote file's requests carry its
      // Companion credentials.
      if (
        status.companion_url &&
        TL_COMPANION.test(status.companion_url) &&
        TL_COMPANION.test(file.remote.companionUrl)
      ) {
        const newHost = status.companion_url.replace(/\/$/, '')
        const path = file.remote.url
          .replace(file.remote.companionUrl, '')
          .replace(/^\//, '')

        remote = {
          ...file.remote,
          companionUrl: newHost,
          url: `${newHost}/${path}`,
        }
      }
    }

    // Store the Assembly ID this file is in on the file under the `transloadit` key.
    const newFile = {
      ...file,
      transloadit: {
        assembly: assemblyId,
      },
    }
    // Only configure the Tus plugin if we are uploading straight to Transloadit (the default).
    if (!this.opts.importFromUploadURLs) {
      // A file entering a newly created Assembly in Tus mode must be uploaded
      // to it, even if its upload to a previous failed Assembly had completed.
      const resetUpload = file.progress.uploadComplete
        ? {
            uploadURL: undefined,
            progress: {
              ...file.progress,
              uploadComplete: false,
              uploadStarted: null,
              bytesUploaded: 0,
              percentage: 0,
            },
          }
        : {}
      Object.assign(newFile, { meta, tus, remote, ...resetUpload })
    }
    return newFile
  }

  async #createAssembly(
    fileIDs: string[],
    assemblyOptions: OptionsWithRestructuredFields,
    cancelled: () => boolean,
    getCurrentFileIDs: () => string[],
  ): Promise<{ assembly: Assembly; fileIDs: string[] } | null> {
    this.uppy.log('[Transloadit] Create Assembly')

    try {
      const newAssembly = await this.client.createAssembly({
        ...assemblyOptions,
        expectedFiles: fileIDs.length,
      })

      const latestFileIDs = getCurrentFileIDs()
      const files = this.uppy
        .getFiles()
        .filter(({ id }) => latestFileIDs.includes(id))

      if ((files.length === 0 && fileIDs.length !== 0) || cancelled()) {
        // All files have been removed, or the upload was cancelled: cancelling.
        await this.client.cancelAssembly(newAssembly)
        return null
      }

      // A concurrent retry can move one of this upload's files into its own
      // upload while `createAssembly` is in flight: abandon this Assembly
      // (its `expectedFiles` is now wrong) and create one for the files still
      // owned by this upload.
      const membershipChanged =
        latestFileIDs.length !== fileIDs.length ||
        latestFileIDs.some((id) => !fileIDs.includes(id))
      if (membershipChanged) {
        await this.client.cancelAssembly(newAssembly)
        return this.#createAssembly(
          latestFileIDs,
          assemblyOptions,
          cancelled,
          getCurrentFileIDs,
        )
      }

      const assembly = new Assembly(newAssembly, this.#rateLimitedQueue)
      const { status } = assembly
      const assemblyID = ensureAssemblyId(status)

      const updatedFiles: Record<string, UppyFile<M, B>> = {}
      for (const file of files) {
        updatedFiles[file.id] = this.#attachAssemblyMetadata(file, status)
      }

      this.uppy.setState({
        files: {
          ...this.uppy.getState().files,
          ...updatedFiles,
        },
      })

      this.uppy.emit('transloadit:assembly-created', status, latestFileIDs)

      this.uppy.log(`[Transloadit] Created Assembly ${assemblyID}`)
      return { assembly, fileIDs: latestFileIDs }
    } catch (e) {
      const err = toError(e)
      // TODO: use AssemblyError?
      const wrapped = new ErrorWithCause(
        `${this.i18n('creatingAssemblyFailed')}: ${err.message}`,
        { cause: err },
      )
      if ('details' in err) {
        // @ts-expect-error details is not in the Error type
        wrapped.details = err.details
      }
      if ('assembly' in err) {
        // @ts-expect-error assembly is not in the Error type
        wrapped.assembly = err.assembly
      }
      throw wrapped
    }
  }

  #createAssemblyWatcher(idOrArrayOfIds: string | string[]) {
    // AssemblyWatcher tracks completion states of all Assemblies in this upload.
    const ids = Array.isArray(idOrArrayOfIds)
      ? idOrArrayOfIds
      : [idOrArrayOfIds]
    const watcher = new AssemblyWatcher(this.uppy, ids)

    watcher.on('assembly-complete', (id: string) => {
      const use = this.#inUseWithId(id)
      if (use) use.completed = true
      const files = this.getAssemblyFiles(id)
      for (const file of files) {
        this.completedFiles[file.id] = true
        this.uppy.emit('postprocess-complete', file)
      }
    })

    watcher.on(
      'assembly-error',
      (id: string, error: Error, importFileID?: string) => {
        // Its upload ends with the error, so nothing waits for it any more. A
        // late error of an older (cancelled) Assembly finds nothing in use.
        const use = this.#inUseWithId(id)
        if (use) {
          this.#release(use)
          // An import failure leaves the Assembly short of its expected files:
          // cancel it on the server, matching `#onTusError`.
          if (importFileID != null) {
            this.#cancelAssembly(use.assembly).catch((cancelError) =>
              this.uppy.log(cancelError),
            )
          }
        }
        this.#reportAssemblyError(id, error, importFileID)
      },
    )

    return watcher
  }

  /** The Assembly upload `uploadID` is using, if any. */
  #inUseBy(uploadID: string) {
    for (const use of this.#inUse) {
      if (use.uploadID === uploadID) return use
    }
    return undefined
  }

  /** The Assembly `id` in use, if any. */
  #inUseWithId(id: string | undefined) {
    for (const use of this.#inUse) {
      if (use.assembly.status.assembly_id === id) return use
    }
    return undefined
  }

  /**
   * Done with an Assembly, however its upload ended: it stops updating, and
   * the next upload creates its own rather than take it. The live one (the
   * UI's) is another in use, if any; clearing it also clears `assemblyStatus`.
   */
  #release(use: AssemblyUse<M, B>) {
    this.#inUse.delete(use)
    use.assembly.close()
    use.watcher.stop()
    if (this.assembly === use.assembly) {
      const next = this.#inUse.values().next().value?.assembly
      // Showing another upload's Assembly is no new run: the error this one
      // just failed with stays without a transient clear.
      this.#setAssembly(next, { preserveError: true })
    }
  }

  /** Lets go of every Assembly, and of a live one that was set from outside. */
  #releaseAll() {
    const uses = [...this.#inUse]
    // Emptied first, so the live slot is cleared once instead of moving on
    // to each remaining Assembly in turn.
    this.#inUse.clear()
    for (const use of uses) this.#release(use)
    if (this.assembly) {
      this.assembly.close()
      this.assembly = undefined
    }
  }

  /** Fails the files of Assembly `id` and reports the error. */
  #reportAssemblyError(id: string, error: Error, importFileID?: string) {
    // Clear postprocessing state for all our files. For an import failure in
    // `importFromUploadURLs` mode, leave siblings still uploading to their
    // uploader (failing them mid-transfer lets a retry upload them a second
    // time); they fail once their upload finishes (`#onFileUploadURLAvailable`).
    const filesFromAssembly = this.getAssemblyFiles(id).filter(
      (file) =>
        importFileID == null ||
        file.id === importFileID ||
        file.progress.uploadComplete,
    )
    for (const file of filesFromAssembly) {
      // TODO Maybe make a postprocess-error event here?

      if (importFileID == null || !file.error) {
        this.uppy.emit('upload-error', file, error)
      }
      this.uppy.emit('postprocess-complete', file)
    }

    // Reset `tus` key in the file state, so when the upload is retried,
    // old tus upload is not re-used — Assebmly expects a new upload, can't currently
    // re-use the old one. See: https://github.com/transloadit/uppy/issues/4412
    // and `onReceiveUploadUrl` in @uppy/tus
    const files = { ...this.uppy.getState().files }
    let changed = false
    for (const file of filesFromAssembly) {
      if (!files[file.id] || !('tus' in files[file.id])) continue
      const { tus: _deleted, ...rest } = files[file.id]
      files[file.id] = rest as UppyFile<M, B>
      changed = true
    }
    if (changed) {
      this.uppy.setState({ files })
    }

    this.uppy.emit('error', error)
  }

  #shouldWaitAfterUpload() {
    return this.opts.waitForEncoding || this.opts.waitForMetadata
  }

  /**
   * Used when `importFromUploadURLs` is enabled: reserves all files in
   * the Assembly.
   */
  #reserveFiles(assembly: Assembly, fileIDs: string[]) {
    return Promise.all(
      fileIDs.map((fileID) => {
        const file = this.uppy.getFile(fileID)
        return this.client.reserveFile(assembly.status, file)
      }),
    )
  }

  /**
   * Mirrors the live Assembly status into plugin state and lets Golden
   * Retriever serialize it for restore. `assemblyStatus` is written
   * unconditionally — when `this.assembly = undefined`, `assemblyResponse`
   * is undefined and `assemblyStatus` clears too. `lastAssemblyStatus`
   * captures the most recent non-null status so the UI can keep displaying
   * the previous run's result after `assemblyStatus` clears.
   */
  #handleAssemblyStatusUpdate = (
    assemblyResponse: AssemblyResponse | undefined,
  ) => {
    this.setPluginState(
      assemblyResponse != null
        ? {
            lastAssemblyStatus: assemblyResponse,
            assemblyStatus: assemblyResponse,
          }
        : { assemblyStatus: undefined },
    )
    this.uppy.emit('restore:plugin-data-changed', {
      [this.id]: assemblyResponse ? { assemblyResponse } : undefined,
    })
  }

  #setAssembly(
    newAssembly: Assembly | undefined,
    { preserveError = false } = {},
  ) {
    // Detach unconditionally. Only unsubscribing when clearing left the old
    // assembly attached whenever one live assembly replaced another, so its
    // later failure would write over the new run's status, and assigning the
    // same assembly twice would subscribe twice.
    this.assembly?.off('status', this.#handleAssemblyStatusUpdate)
    this.#assembly = newAssembly

    if (newAssembly && !preserveError) {
      // A new run starts clean. Write this before the status so no
      // subscriber sees the new status next to the previous run's error.
      this.setPluginState({ error: undefined })
    }

    this.#handleAssemblyStatusUpdate(newAssembly?.status)

    newAssembly?.on('status', this.#handleAssemblyStatusUpdate)
  }

  get assembly() {
    return this.#assembly
  }
  set assembly(newAssembly: Assembly | undefined) {
    this.#setAssembly(newAssembly)
  }

  /**
   * Used when `importFromUploadURLs` is enabled: adds files to the Assembly
   * once they have been fully uploaded.
   */
  #onFileUploadURLAvailable = (rawFile: UppyFile<M, B> | undefined) => {
    const file = this.uppy.getFile(rawFile!.id)
    // Its Assembly, which may have been let go of meanwhile (another of its
    // files failed, say): nothing to add the file to then, so it must not
    // count as uploaded to Transloadit. One failed with its Assembly already
    // is not failed twice.
    const use = this.#inUseWithId(file?.transloadit?.assembly)
    if (!use) {
      if (file?.transloadit?.assembly && !file.error) {
        this.uppy.emit(
          'upload-error',
          file,
          new Error(
            'Transloadit: The Assembly for this file ended before the file could be added to it.',
          ),
        )
      }
      return
    }

    if (use.importedFiles.has(file.id)) return
    use.importedFiles.add(file.id)

    const { status } = use.assembly

    use.imports.push(
      this.client.addFile(status, file).then(
        () => {},
        (err) => {
          this.uppy.log(err)
          // Cancelled or let go of while the import was in flight: do not emit
          // a late import-error for an Assembly that already ended.
          if (!this.#inUse.has(use)) return
          this.uppy.emit('transloadit:import-error', status, file.id, err)
        },
      ),
    )
  }

  #findFile(uploadedFile: AssemblyFile) {
    const files = this.uppy.getFiles()
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      // Completed file upload.
      if (
        uploadedFile.tus_upload_url &&
        file.uploadURL === uploadedFile.tus_upload_url
      ) {
        return file
      }
      // In-progress file upload.
      if (
        uploadedFile.tus_upload_url &&
        file.tus &&
        file.tus.uploadUrl === uploadedFile.tus_upload_url
      ) {
        return file
      }
      if (!uploadedFile.is_tus_file) {
        // Fingers-crossed check for non-tus uploads, eg imported from S3.
        if (
          file.name === uploadedFile.name &&
          file.size === uploadedFile.size
        ) {
          return file
        }
      }
    }
    return undefined
  }

  #onFileUploadComplete(assembly: Assembly, uploadedFile: AssemblyFile) {
    const assemblyId = ensureAssemblyId(assembly.status)
    const state = this.getPluginState()
    const file = this.#findFile(uploadedFile)
    if (!file) {
      this.uppy.log(
        '[Transloadit] Couldn’t find the file, it was likely removed in the process',
      )
      return
    }
    this.setPluginState({
      files: {
        ...state.files,
        [uploadedFile.id]: {
          assembly: assemblyId,
          id: file.id,
          uploadedFile,
        },
      },
    })
    // Its own status: the live one may be another upload's.
    this.uppy.emit('transloadit:upload', uploadedFile, assembly.status)
  }

  #onResult(assembly: Assembly, stepName: string, result: AssemblyResult) {
    const assemblyId = ensureAssemblyId(assembly.status)
    const state = this.getPluginState()

    if (!('id' in result)) {
      console.warn('Result has no id', result)
      return
    }
    if (typeof result.id !== 'string') {
      console.warn('Result has no id of type string', result)
      return
    }

    const entry = {
      result,
      stepName,
      id: result.id,
      assembly: assemblyId,
    }

    this.setPluginState({
      results: [...state.results, entry],
    })
    this.uppy.emit(
      'transloadit:result',
      stepName,
      entry.result,
      assembly.status,
    )
  }

  /**
   * When an Assembly has finished processing, get the final state
   * and emit it.
   */
  async #onAssemblyFinished(assembly: Assembly) {
    // Polling emits its lifecycle events before storing the status.
    await Promise.resolve()
    const { status } = assembly
    const finalStatus =
      status.ok === 'ASSEMBLY_COMPLETED' || status.ok === 'ASSEMBLY_CANCELED'
        ? status
        : await this.client
            .getAssemblyStatus(getAssemblyUrlSsl(status))
            .catch((err: Error) => err)
    // Nothing cancels this request, so the assembly may have been cancelled
    // or let go of locally while it was in flight. Whatever ended it has
    // already notified the watcher, and the consumer does not want a
    // completion for an assembly they just cancelled. One still in use
    // counts even when it is not the live one: another upload's may be.
    const inUse = [...this.#inUse].some((use) => use.assembly === assembly)
    if (!inUse && assembly !== this.assembly) return

    if (finalStatus instanceof Error) {
      // Without a terminal event the AssemblyWatcher, and with it
      // `uppy.upload()`, would never settle.
      assembly.emit('error', finalStatus)
      return
    }

    assembly.status = finalStatus
    // Like the `assembly_finished` message this mirrors, this says the
    // assembly ended, not that it succeeded: the status carries `ok` and
    // `error` so the consumer can tell a success from a cancellation or a
    // failure.
    this.uppy.emit('transloadit:complete', assembly.status)
  }

  async #cancelAssembly(assembly: Assembly) {
    await this.client.cancelAssembly(assembly.status)
    // Its status may have been updated after the cancellation was triggered.
    this.uppy.emit('transloadit:assembly-cancelled', assembly.status)
  }

  /**
   * When all files are removed, cancel in-progress Assemblies.
   */
  #onCancelAll = async () => {
    this.#cancels += 1
    // Every upload ends here, but core keeps one without files (a Template
    // importing its own inputs) in `currentUploads`: it must not hold
    // admission closed, nor have later steps run for it.
    for (const id of Object.keys(this.uppy.getState().currentUploads)) {
      this.#endedUploads.add(id)
    }
    // Whatever was showing, a live assembly or a previous run's error, is gone.
    this.setPluginState({ error: undefined })

    // Every Assembly in use, any still reserving files, and the live one if
    // it was set from outside.
    const assemblies = new Set([
      ...[...this.#inUse].map((use) => use.assembly),
      ...this.#pendingAssemblies,
    ])
    this.#pendingAssemblies.clear()
    if (this.assembly) assemblies.add(this.assembly)
    this.#restoredCancel?.()
    // Let go of them before the requests go out: a late SSE frame must not
    // resurrect one, the UI must reset even when a cancel request fails
    // (offline, say), and an upload started before the requests return must
    // create its own Assembly, not take one of these.
    this.#releaseAll()
    // Reopen admission and send cancel requests even if a listener throws.
    for (const assembly of assemblies) {
      try {
        this.uppy.emit('transloadit:assembly-cancel', assembly.status)
      } catch (err) {
        this.uppy.log(err, 'error')
      }
    }
    // Every upload has ended: reopen now, not after the requests, when a
    // newer upload may hold admission.
    this.#allowNewUploadIfIdle()
    // Together: one request that never settles must not hold up the others.
    await Promise.all(
      [...assemblies].map((assembly) =>
        this.#cancelAssembly(assembly).catch((err) => this.uppy.log(err)),
      ),
    )
  }

  #onRestored = (pluginData: Record<string, PersistentState>) => {
    const savedState: {
      assemblyResponse?: PersistentState['assemblyResponse']
    } = pluginData?.[this.id] ? pluginData[this.id] : {}
    const previousAssembly = savedState.assemblyResponse

    if (!previousAssembly) {
      // Nothing to restore.
      return
    }

    // Convert loaded Assembly statuses to a Transloadit plugin state object.
    const restoreState = () => {
      const files: Record<
        string,
        { id: string; assembly: string; uploadedFile: AssemblyFile }
      > = {}
      const results: {
        result: AssemblyResult
        stepName: string
        id: string
        assembly: string
      }[] = []
      const id = ensureAssemblyId(previousAssembly)

      if (previousAssembly.uploads) {
        for (const uploadedFile of previousAssembly.uploads) {
          const file = this.#findFile(uploadedFile)
          if (!file) continue
          files[uploadedFile.id] = {
            id: file.id,
            assembly: id,
            uploadedFile,
          }
        }
      }

      const state = this.getPluginState()
      const restoredResults = previousAssembly.results ?? {}

      for (const stepName of Object.keys(restoredResults)) {
        const stepResults = restoredResults[stepName] ?? []
        for (const result of stepResults) {
          if (!('id' in result)) {
            console.warn('Result has no id', result)
            continue
          }
          if (typeof result.id !== 'string') {
            console.warn('Result has no id of type string', result)
            continue
          }
          if (!('original_id' in result)) {
            console.warn('Result has no original_id', result)
            continue
          }
          if (typeof result.original_id !== 'string') {
            console.warn('Result has no original_id of type string', result)
            continue
          }
          const file =
            files[result.original_id] ?? state.files[result.original_id]
          results.push({
            id: result.id,
            result: { ...result, localId: file ? file.id : null },
            stepName,
            assembly: id,
          })
        }
      }

      const assembly = new Assembly(previousAssembly, this.#rateLimitedQueue)
      this.assembly = assembly
      this.setPluginState({ files, results })
      return files
    }

    // Set up the Assembly instances and AssemblyWatchers for existing Assemblies.
    const restoreAssemblies = (ids: string[]) => {
      const assembly = this.assembly!
      const assemblyID = ensureAssemblyId(previousAssembly)
      // The restored upload whose files are in it (another may be restored
      // too, and only the live Assembly is saved): all of them, else any. If
      // core restored none, the next upload to prepare claims it.
      const inIt = new Set(this.getAssemblyFiles(assemblyID).map((f) => f.id))
      const uploads = Object.entries(this.uppy.getState().currentUploads)
      const [uploadID] =
        uploads.find(
          ([, { fileIDs }]) =>
            fileIDs.length > 0 && fileIDs.every((id) => inIt.has(id)),
        ) ??
        uploads.find(([, { fileIDs }]) => fileIDs.some((id) => inIt.has(id))) ??
        []
      const alreadyCompleted = previousAssembly.ok === 'ASSEMBLY_COMPLETED'
      const watcher = this.#createAssemblyWatcher(assemblyID)
      const use: AssemblyUse<M, B> = {
        assembly,
        uploadID,
        watcher,
        imports: [],
        importedFiles: new Set(),
        restored: true,
        completed: alreadyCompleted,
      }
      this.#inUse.add(use)
      const restoredFileIDs = [...new Set([...ids, ...inIt])]
      if (alreadyCompleted) {
        // Already terminal when saved: mark its files complete and settle the
        // watcher without connecting or polling (a failed refresh must not
        // downgrade an already-completed Assembly to an error).
        for (const fileID of restoredFileIDs) {
          this.completedFiles[fileID] = true
          const file = this.uppy.getFile(fileID)
          if (file) this.uppy.emit('postprocess-complete', file)
        }
        watcher.stop()
      } else {
        // Its files still uploading at the reload are not in its `uploads` yet.
        this.#connectAssembly(assembly, restoredFileIDs)
      }
      return alreadyCompleted
    }

    // Force-update Assembly to check for missed events.
    const updateAssembly = () => {
      return this.assembly?.update()
    }

    // Restore all Assembly state.
    const cancelledWait = new Promise<void>((resolve) => {
      this.#restoredCancel = resolve
    })
    this.restored = (async () => {
      try {
        const files = restoreState()
        // By their Uppy ids, as `#connectAssembly` reports progress on them.
        const alreadyCompleted = restoreAssemblies(
          Object.values(files).map(({ id }) => id),
        )
        if (!alreadyCompleted) {
          await Promise.race([updateAssembly(), cancelledWait])
        }
      } finally {
        this.restored = null
        this.#restoredCancel = null
      }
    })()

    this.restored.catch((err) => {
      this.uppy.log('Failed to restore', err)
    })
  }

  #connectAssembly(assembly: Assembly, ids: UppyFile<M, B>['id'][]) {
    assembly.on('upload', (file: AssemblyFile) => {
      this.#onFileUploadComplete(assembly, file)
    })
    assembly.on('error', (error: AssemblyStateError) => {
      error.assembly = assembly.status
      // A cancelled or replaced assembly must not write over the current
      // run's state, but the event still has to go out: AssemblyWatcher
      // settles `#afterUpload` off it.
      if (assembly === this.assembly) {
        this.setPluginState({ error })
      }
      this.uppy.emit('transloadit:assembly-error', assembly.status, error)
    })

    assembly.on('executing', () => {
      this.uppy.emit('transloadit:assembly-executing', assembly.status)
    })

    assembly.on(
      'execution-progress',
      (details: { progress_combined?: number }) => {
        this.uppy.emit('transloadit:execution-progress', details)

        if (details.progress_combined != null) {
          // TODO: Transloadit emits progress information for the entire Assembly combined
          // (progress_combined) and for each imported/uploaded file (progress_per_original_file).
          // Uppy's current design requires progress to be set for each file, which is then
          // averaged to get the total progress (see calculateProcessingProgress.js).
          // Therefore, we currently set the combined progres for every file, so that this is
          // the same value that is displayed to the end user, although we have more accurate
          // per-file progress as well. We cannot use this here or otherwise progress from
          // imported files would not be counted towards the total progress because imported
          // files are not registered with Uppy.
          for (const file of this.uppy.getFilesByIds(ids)) {
            this.uppy.emit('postprocess-progress', file, {
              mode: 'determinate',
              value: details.progress_combined / 100,
              message: this.i18n('encoding'),
            })
          }
        }
      },
    )

    if (this.opts.waitForEncoding) {
      assembly.on('result', (stepName: string, result: AssemblyResult) => {
        this.#onResult(assembly, stepName, result)
      })
    }

    const onAssemblyFinished = () => {
      assembly.off('finished', onAssemblyFinished)
      assembly.off('metadata', onAssemblyFinished)
      this.#onAssemblyFinished(assembly).catch((err) => this.uppy.log(err))
    }
    if (this.#shouldWaitAfterUpload()) {
      assembly.on('finished', onAssemblyFinished)
    }
    if (this.opts.waitForMetadata && !this.opts.waitForEncoding) {
      assembly.on('metadata', onAssemblyFinished)
    }

    // No need to connect to the socket if the Assembly has completed by now.
    if (assembly.status.ok === 'ASSEMBLY_COMPLETED') {
      return assembly
    }

    assembly.connect()
    return assembly
  }

  #prepareUpload = async (fileIDs: string[], uploadID: string) => {
    // Cancelled while waiting below. Core does not stop a running preprocessor,
    // and a file added again meanwhile has the id of the removed one, so the
    // files alone cannot tell: an Assembly created now would attach to that
    // file and be reused by the next batch, whatever it was signed for. An
    // upload without files (a Template importing its own inputs) even stays
    // in `currentUploads` when all are cancelled.
    const cancelsAtStart = this.#cancels
    const dropped = () =>
      this.#cancels !== cancelsAtStart ||
      // Cancelled before this step started (an earlier preprocessor was
      // pending): an upload without files is still in `currentUploads`.
      this.#endedUploads.has(uploadID) ||
      !(uploadID in this.uppy.getState().currentUploads)
    const cancelled = () =>
      // Removed (or its Uppy destroyed) while waiting: core keeps running a
      // preprocessor that has started.
      this.uppy.getPlugin(this.id) !== this || dropped()
    // Removed with the upload still going, it has nothing to upload to: it
    // fails, rather than go on to the uploader and end as if its files had
    // reached Transloadit. Its files get the error, so they can be retried.
    const failRemoved = (): never => {
      const error = new PluginRemovedError()
      for (const fileID of fileIDs) {
        const file = this.uppy.getFile(fileID)
        this.uppy.emit('preprocess-complete', file)
        this.uppy.emit('upload-error', file, error)
      }
      throw error
    }
    // Cancelled, or the plugin removed, before this step started (an earlier
    // preprocessor was pending): nothing is signed, closed or counted for it.
    if (cancelled()) {
      if (!dropped()) failRemoved()
      return
    }
    const currentFileIDs = () => {
      const current = this.uppy.getState().currentUploads[uploadID]
      return current ? current.fileIDs : []
    }
    // Record ownership before publishing `allowNewUpload: false`, so a
    // synchronous `state-update` listener that removes the plugin sees
    // `#closedAdmission` and reopens admission. Only claim ownership when
    // admission was open and Core allows multiple batches.
    if (
      this.uppy.getState().allowNewUpload &&
      this.uppy.opts.allowMultipleUploadBatches !== false &&
      this.uppy.opts.allowMultipleUploads !== false
    ) {
      this.#closedAdmission = true
    }
    this.#preparedUploads.add(uploadID)
    // Ends a cancelled attempt.
    const endCancelled = () => {
      const stranded = !dropped()
      if (this.#closedAdmission) this.#allowNewUploadIfIdle(uploadID)
      else this.#endedUploads.add(uploadID)
      if (stranded) failRemoved()
    }
    // Prevent adding/dropping files during upload to avoid creating multiple assemblies
    // TODO we should rewrite to instead infer allowNewUpload based on upload state
    this.uppy.setState({ allowNewUpload: false })
    // A synchronous `state-update` listener may have cancelled or removed us.
    if (cancelled()) {
      endCancelled()
      return
    }
    // This attempt's Assembly: a restored one it claims, or one it creates.
    // The latter is `created` as well: it is cancelled on the server if the
    // attempt is.
    let assembly: Assembly | undefined
    let created: Assembly | undefined
    let activeFileIDs = currentFileIDs()

    try {
      // Fetching the options can fail like creating the Assembly can; both
      // must fail the files and allow new uploads, as a retry has no `error`
      // event to fall back on.
      const assemblyOptions = (
        typeof this.opts.assemblyOptions === 'function'
          ? await this.opts.assemblyOptions()
          : this.opts.assemblyOptions
      ) as OptionsWithRestructuredFields

      assemblyOptions.fields = {
        ...(assemblyOptions.fields ?? {}),
      }
      validateParams(assemblyOptions.params)

      // Re-read after awaiting signing: a concurrent retry may have moved a
      // file out of this upload while options were fetched.
      activeFileIDs = currentFileIDs()

      // Restored with Golden Retriever (#onRestored): for this upload, or an
      // unowned, non-terminal one whose files match all of this upload's files.
      // Never claim an unrelated or already-completed Assembly.
      const restored = cancelled()
        ? undefined
        : (this.#inUseBy(uploadID) ??
          [...this.#inUse].find((use) => {
            if (use.uploadID != null || use.completed) return false
            const id = use.assembly.status.assembly_id
            if (!id || activeFileIDs.length === 0) return false
            return activeFileIDs.every(
              (fileID) =>
                this.uppy.getFile(fileID)?.transloadit?.assembly === id,
            )
          }))
      if (restored) {
        restored.uploadID = uploadID
        assembly = restored.assembly
      } else if (!cancelled()) {
        const result = await this.#createAssembly(
          activeFileIDs,
          assemblyOptions,
          cancelled,
          currentFileIDs,
        )
        if (result) {
          created = result.assembly
          activeFileIDs = result.fileIDs
          assembly = created
          // Track provisionally while reserving so `cancelAll()` / `uninstall()`
          // cancels on the server immediately without waiting for `reserveFile`.
          this.#pendingAssemblies.add(created)
        }
      }
      if (assembly != null && this.opts.importFromUploadURLs && !cancelled()) {
        await this.#reserveFiles(assembly, activeFileIDs)
      }

      if (assembly == null || cancelled()) {
        // Nothing left to upload: every file was removed, or the upload was
        // cancelled while its options were fetched, its Assembly was created
        // or announced (an `assembly-created` listener), or its files were
        // reserved. An Assembly made for this attempt is cancelled on the
        // server if not already cancelled by `cancelAll()` / `uninstall()`.
        const toCancel =
          created && this.#pendingAssemblies.delete(created)
            ? created
            : undefined
        created = undefined
        if (toCancel) await this.#cancelAssembly(toCancel)
        endCancelled()
        return
      }
      // Register ownership before emitting `preprocess-complete`, so a listener
      // that calls `cancelAll()` or `removePlugin()` sees and tears down this
      // Assembly instead of leaving it orphaned and connected afterwards.
      let createdUse: AssemblyUse<M, B> | undefined
      if (created) {
        this.#pendingAssemblies.delete(created)
        createdUse = {
          assembly: created,
          uploadID,
          watcher: this.#createAssemblyWatcher(
            ensureAssemblyId(created.status),
          ),
          imports: [],
          importedFiles: new Set(),
        }
        this.#inUse.add(createdUse)
        this.assembly = created
      }
      for (const fileID of activeFileIDs) {
        const file = this.uppy.getFile(fileID)
        this.uppy.emit('preprocess-complete', file)
      }
      if (created && createdUse) {
        if (!this.#inUse.has(createdUse) || cancelled()) {
          // Cancelled, dropped, or removed from a `preprocess-complete` listener.
          if (this.#inUse.has(createdUse)) {
            this.#release(createdUse)
            await this.#cancelAssembly(created).catch((cancelError) =>
              this.uppy.log(cancelError),
            )
          }
          created = undefined
          endCancelled()
          return
        }
        this.#connectAssembly(created, activeFileIDs)
        // Uploaded already (a retry after its Assembly was let go of):
        // uploaders skip such a file, so no `upload-success` would add it.
        if (this.opts.importFromUploadURLs) {
          for (const fileID of activeFileIDs) {
            const file = this.uppy.getFile(fileID)
            if (file?.progress.uploadComplete) {
              this.#onFileUploadURLAvailable(file)
            }
          }
        }
      }
    } catch (err) {
      const error = toError(err)
      if (error instanceof PluginRemovedError) throw error
      if (cancelled()) {
        // Its files are gone, or belong to a newer upload by now, which owns
        // their error state and admission: this attempt has nothing to report.
        this.uppy.log(
          `[Transloadit] A cancelled upload could not be prepared: ${error.message}`,
          'warning',
        )
        // Its reservation failed, say: cancel if not already cancelled.
        if (created && this.#pendingAssemblies.delete(created)) {
          await this.#cancelAssembly(created).catch((cancelError) =>
            this.uppy.log(cancelError),
          )
        }
        endCancelled()
        return
      }
      // The Assembly it failed with (a restored one whose reservation was
      // rejected, say) is let go of, so a retry does not fail with it again.
      // Before its files fail: their failure must not fail or cancel it again.
      const use = this.#inUseBy(uploadID)
      if (use) this.#release(use)
      for (const fileID of activeFileIDs) {
        const file = this.uppy.getFile(fileID)
        // Clear preprocessing state when the Assembly could not be created,
        // otherwise the UI gets confused about the lingering progress keys
        this.uppy.emit('preprocess-complete', file)
        // Skip files already failed (e.g. a restored Assembly errored before
        // its pending reservation rejected).
        if (file && !file.error) {
          this.uppy.emit('upload-error', file, error)
        }
      }
      // Made for this attempt and of no use to it now: not left open on the
      // server. Not awaited, so the error is not held up (offline, say).
      if (created && this.#pendingAssemblies.delete(created)) {
        this.#cancelAssembly(created).catch((cancelError) =>
          this.uppy.log(cancelError),
        )
      }
      // Reopen admission, unless another upload still holds it closed.
      if (this.#closedAdmission) this.#allowNewUploadIfIdle(uploadID)
      else this.#endedUploads.add(uploadID)
      throw error
    }
  }

  /**
   * Files may be added again once an attempt ends with nothing to upload or
   * fails, unless another upload is preparing or running meanwhile and holds
   * that. `endedUploadID` is the attempt itself. Core only drops it once its
   * preprocessor has thrown, so it does not count, and neither does any other
   * attempt that has ended meanwhile (two retries failing in the same turn
   * each still see the other).
   */
  #allowNewUploadIfIdle(endedUploadID?: string) {
    // Removed: admission is no longer this plugin's to open (a replacement's
    // upload may hold it).
    if (this.uppy.getPlugin(this.id) !== this) return
    if (endedUploadID) this.#endedUploads.add(endedUploadID)
    const { currentUploads } = this.uppy.getState()
    // Dropped by core by now: nothing left to count or discount.
    for (const ids of [this.#endedUploads, this.#preparedUploads]) {
      for (const id of ids) if (!(id in currentUploads)) ids.delete(id)
    }
    const running = [...this.#preparedUploads].filter(
      (id) => !this.#endedUploads.has(id),
    )
    if (running.length === 0) {
      this.#closedAdmission = false
      if (
        this.uppy.opts.allowMultipleUploadBatches !== false &&
        this.uppy.opts.allowMultipleUploads !== false
      ) {
        this.uppy.setState({ allowNewUpload: true })
      }
    }
  }

  /**
   * Core drops an upload without an event of its own: a retry whose uploader
   * rejects (XHRUpload with `bundle: true`, say) ends with no `error` after
   * the drop, as does one whose last file is removed, and both skip
   * `#afterUpload`. So the Assembly such an upload was using is let go of
   * here, and the admission this plugin closed is checked again.
   * Once the update is done: core hands `next` to the UI plugins after this
   * event, which would render over a state set from in here.
   */
  #onStateUpdate: UppyEventMap<M, B>['state-update'] = (prev, next) => {
    if (prev.currentUploads === next.currentUploads) return
    const dropped = [...this.#inUse].filter(
      ({ uploadID }) => uploadID != null && !(uploadID in next.currentUploads),
    )
    // If Core already reopened admission (e.g. `removeFile()` removed the last
    // file) and none of our prepared uploads remain, this plugin no longer
    // holds admission closed; a queued microtask must not clobber a newer
    // upload that closes admission synchronously afterwards.
    if (next.allowNewUpload && this.#closedAdmission) {
      const stillRunning = [...this.#preparedUploads].some(
        (id) => id in next.currentUploads && !this.#endedUploads.has(id),
      )
      if (!stillRunning) this.#closedAdmission = false
    }
    const reopen =
      this.#closedAdmission &&
      !next.allowNewUpload &&
      Object.keys(next.currentUploads).length <
        Object.keys(prev.currentUploads).length
    if (dropped.length === 0 && !reopen) return
    queueMicrotask(() => {
      for (const use of dropped) {
        if (!this.#inUse.has(use)) continue
        this.#release(use)
        // Abnormally dropped before `#afterUpload` (files removed, uploader
        // rejected): don't leave a newly created Assembly open on the server.
        if (!use.restored) {
          this.#cancelAssembly(use.assembly).catch((err) => this.uppy.log(err))
        }
      }
      if (reopen && this.#closedAdmission) this.#allowNewUploadIfIdle()
    })
  }

  #afterUpload = async (fileIDs: string[], uploadID: string): Promise<void> => {
    // If we're still restoring state, wait for that to be done.
    await this.restored
    // Plugin removed while `importFromUploadURLs` still had files not yet
    // imported into their Assembly: fail those files so Core does not report
    // them as successful.
    const importedBeforeUninstall = this.#uninstalledImports.get(uploadID)
    if (importedBeforeUninstall) {
      this.#uninstalledImports.delete(uploadID)
      const error = new PluginRemovedError()
      for (const fileID of fileIDs) {
        const file = this.uppy.getFile(fileID)
        if (file && !file.error && !importedBeforeUninstall.has(fileID)) {
          this.uppy.emit('upload-error', file, error)
          this.uppy.emit('postprocess-complete', file)
        }
      }
      return
    }
    // Cancelled before or during preparation (e.g. a fileless upload Core kept
    // in `currentUploads`), or plugin removed: leave result and admission alone.
    if (
      this.#endedUploads.has(uploadID) ||
      this.uppy.getPlugin(this.id) !== this ||
      !(uploadID in this.uppy.getState().currentUploads)
    ) {
      return
    }
    // This upload's Assembly, if it got one: a cancelled or failed one has
    // none, and the live one may be another upload's.
    const use = this.#inUseBy(uploadID)
    const assembly = use?.assembly
    try {
      const files = fileIDs
        .map((fileID) => this.uppy.getFile(fileID))
        // Only use surviving files without errors
        .filter((file): file is UppyFile<M, B> => file != null && !file.error)

      // Golden Retriever can resume an `importFromUploadURLs` upload after its
      // external transfer completed (`uploadComplete: true`) but before
      // `addFile` reached the Assembly; replay any missing imports once.
      if (use?.restored && this.opts.importFromUploadURLs) {
        const uploadedIds = new Set(
          (use.assembly.status.uploads ?? [])
            .map((uploadedFile) => this.#findFile(uploadedFile)?.id)
            .filter((id): id is string => id != null),
        )
        for (const file of files) {
          if (
            file.progress.uploadComplete &&
            !uploadedIds.has(file.id) &&
            !use.importedFiles.has(file.id)
          ) {
            this.#onFileUploadURLAvailable(file)
          }
        }
      }

      const closeSocketConnections = () => {
        assembly?.close()
      }

      // If we don't have to wait for encoding metadata or results, we can close
      // the socket immediately and finish the upload.
      if (!this.#shouldWaitAfterUpload()) {
        closeSocketConnections()
        // Its files are only in once their imports are: a failed one fails
        // its file (through the watcher, which goes once this upload ends).
        // Unless the Assembly is let go of meanwhile (cancelled, say).
        if (use) {
          await Promise.race([
            Promise.allSettled(use.imports),
            use.watcher.promise,
          ])
        }
        const status = assembly?.status
        // Let go of early (failed, cancelled): its status is stale, not the
        // upload's outcome.
        if (status != null && use && this.#inUse.has(use)) {
          this.uppy.addResultData(uploadID, {
            transloadit: [status],
          })
        }
        return
      }

      // If no Assembly is in use for this upload (e.g. released on an earlier
      // upload-error or assembly-error), do not attach a `transloadit` entry.
      if (!use) {
        return
      }

      for (const file of files) {
        if (Object.hasOwn(this.completedFiles, file.id)) {
          continue
        }

        this.uppy.emit('postprocess-progress', file, {
          mode: 'indeterminate',
          message: this.i18n('encoding'),
        })
      }

      // Settles once the Assembly is done or has failed, or once it is let go
      // of (cancelled, or its upload dropped by core) while waited for.
      await use.watcher.promise
      // assembly is now done processing!
      closeSocketConnections()
      const status = assembly?.status
      if (status != null && this.#inUse.has(use)) {
        this.uppy.addResultData(uploadID, {
          transloadit: [status],
        })
      }
    } finally {
      // in case allowMultipleUploadBatches is true and the user wants to upload again,
      // we need to allow a new assembly to be created.
      // see https://github.com/transloadit/uppy/issues/5397
      if (use) this.#release(use)
      // Allow new uploads now that this upload is complete, unless another
      // one is still preparing or running (or admission was not closed by us).
      if (this.#closedAdmission) this.#allowNewUploadIfIdle(uploadID)
      else this.#endedUploads.add(uploadID)
    }
  }

  /**
   * Not every `error` is an upload's (core refuses an `upload()` with one
   * while a batch runs, say), and one that is was reported with its file
   * (`#onTusError`) or its Assembly (the watcher) first: no Assembly is let
   * go of here.
   */
  #onError = (err: { name: string; message: string; details?: string }) => {
    this.client
      .submitError(err)
      // if we can't report the error that sucks
      .catch(sendErrorToConsole(err))

    // Reopen admission after a failed upload (core has dropped it by now),
    // unless another one is still preparing or running.
    this.#allowNewUploadIfIdle()
  }

  #onTusError = (file: UppyFile<M, B> | undefined, err: Error) => {
    // Its Assembly cannot complete without it: its upload stops waiting for
    // that. Another upload's Assembly is not touched; a file that failed
    // before it got one (a failed preparation) has none.
    const use = this.#inUseWithId(file?.transloadit?.assembly)
    if (use) {
      this.#release(use)
      if (this.opts.importFromUploadURLs) {
        // The Assembly is of no use now, and must not process the files it
        // already has. Cancelled first, so a throwing `upload-error` listener
        // below cannot leave it open.
        this.#cancelAssembly(use.assembly).catch((cancelError) =>
          this.uppy.log(cancelError),
        )
        // Its other files that finished uploading cannot go through it either:
        // they fail, so a retry adds them to its own Assembly. One still
        // uploading is left to its uploader, which goes on with it: failing it
        // now would let a retry upload it a second time. It fails once its
        // upload ends, by itself or as its Assembly is gone
        // (`#onFileUploadURLAvailable`).
        const id = ensureAssemblyId(use.assembly.status)
        for (const sibling of this.getAssemblyFiles(id)) {
          if (sibling.error || !sibling.progress.uploadComplete) continue
          this.uppy.emit(
            'upload-error',
            sibling,
            new Error(
              `Transloadit: The Assembly for this file cannot complete, because another of its files failed to upload${err?.message ? `: ${err.message}` : '.'}`,
            ),
          )
          this.uppy.emit('postprocess-complete', sibling)
        }
      }
    }
    if (err?.message?.startsWith('tus: ')) {
      const endpoint = (
        err as TusDetailedError
      ).originalRequest?.getUnderlyingObject()?.responseURL as string
      this.client
        .submitError(err, { endpoint })
        // if we can't report the error that sucks
        .catch(sendErrorToConsole(err))
    }
  }

  override install(): void {
    this.uppy.addPreProcessor(this.#prepareUpload)
    this.uppy.addPostProcessor(this.#afterUpload)

    // Errors are reported to Transloadit.
    this.uppy.on('error', this.#onError)

    // Handle cancellation.
    this.uppy.on('cancel-all', this.#onCancelAll)
    this.uppy.on('state-update', this.#onStateUpdate)

    this.uppy.on('upload-error', this.#onTusError)

    if (this.opts.importFromUploadURLs) {
      // No uploader needed when importing; instead we take the upload URL from an existing uploader.
      this.uppy.on('upload-success', this.#onFileUploadURLAvailable)
    } else {
      // we don't need it here.
      // the regional endpoint from the Transloadit API before we can set it.
      this.uppy.use(Tus, {
        // Disable tus-js-client fingerprinting, otherwise uploading the same file at different times
        // will upload to an outdated Assembly, and we won't get socket events for it.
        //
        // To resume a Transloadit upload, we need to reconnect to the websocket, and the state that's
        // required to do that is not saved by tus-js-client's fingerprinting. We need the tus URL,
        // the Assembly URL, and the WebSocket URL, at least. We also need to know _all_ the files that
        // were added to the Assembly, so we can properly complete it. All that state is handled by
        // Golden Retriever. So, Golden Retriever is required to do resumability with the Transloadit plugin,
        // and we disable Tus's default resume implementation to prevent bad behaviours.
        storeFingerprintForResuming: false,
        // Send all metadata to Transloadit. Metadata set by the user
        // ends up as in the template as `file.user_meta`
        allowedMetaFields: true,
        // Pass the limit option to @uppy/tus
        limit: this.opts.limit,
        rateLimitedQueue: this.#rateLimitedQueue,
        retryDelays: this.opts.retryDelays,
      })
      this.#tusPlugin = this.uppy.getPlugin('Tus')
    }

    this.uppy.on('restored', this.#onRestored)

    this.setPluginState({
      assemblyStatus: undefined,
      lastAssemblyStatus: undefined,
      error: undefined,
      // Contains file data from Transloadit, indexed by their Transloadit-assigned ID.
      files: {},
      // Contains result data from Transloadit.
      results: [],
    })

    // We cannot cancel individual files because Assemblies tend to contain many files.
    const { capabilities } = this.uppy.getState()
    this.uppy.setState({
      capabilities: {
        ...capabilities,
        individualCancellation: false,
      },
    })
  }

  override uninstall(): void {
    this.uppy.removePreProcessor(this.#prepareUpload)
    this.uppy.removePostProcessor(this.#afterUpload)
    this.uppy.off('error', this.#onError)
    this.uppy.off('cancel-all', this.#onCancelAll)
    this.uppy.off('state-update', this.#onStateUpdate)
    this.uppy.off('upload-error', this.#onTusError)
    this.uppy.off('restored', this.#onRestored)

    if (this.opts.importFromUploadURLs) {
      this.uppy.off('upload-success', this.#onFileUploadURLAvailable)
    }

    // Cancel any newly created Assemblies that were still reserving files, and
    // any in-flight `importFromUploadURLs` Assemblies whose files haven't all
    // been imported yet (recording them so `#afterUpload` fails unimported
    // files instead of reporting them as successful).
    const toCancel = new Set<Assembly>(this.#pendingAssemblies)
    this.#pendingAssemblies.clear()
    if (this.opts.importFromUploadURLs) {
      for (const use of this.#inUse) {
        if (use.restored || !use.uploadID) continue
        const id = use.assembly.status.assembly_id
        if (!id) continue
        const assemblyFiles = this.getAssemblyFiles(id)
        const hasUnimported = assemblyFiles.some(
          (f) => !use.importedFiles.has(f.id),
        )
        if (hasUnimported) {
          this.#uninstalledImports.set(use.uploadID, new Set(use.importedFiles))
          toCancel.add(use.assembly)
        }
      }
    }
    this.#restoredCancel?.()
    // Nothing reports on its Assemblies any more: they stop updating, and an
    // upload waiting for one ends.
    this.#releaseAll()
    for (const assembly of toCancel) {
      this.#cancelAssembly(assembly).catch((err) => this.uppy.log(err))
    }
    // Remove the Tus plugin instance this plugin installed so a replacement
    // Transloadit plugin can be installed cleanly on the same Uppy instance.
    if (
      this.#tusPlugin &&
      this.uppy.getPlugin(this.#tusPlugin.id) === this.#tusPlugin
    ) {
      this.uppy.removePlugin(this.#tusPlugin)
    }
    this.#tusPlugin = undefined
    // What this plugin held closed is open again: nothing of it is left to
    // reopen it later (an uploader that rejects, say).
    if (this.#closedAdmission) {
      this.#closedAdmission = false
      if (
        this.uppy.opts.allowMultipleUploadBatches !== false &&
        this.uppy.opts.allowMultipleUploads !== false
      ) {
        this.uppy.setState({ allowNewUpload: true })
      }
    }

    const { capabilities } = this.uppy.getState()
    this.uppy.setState({
      capabilities: {
        ...capabilities,
        individualCancellation: true,
      },
    })
  }

  getAssembly(): AssemblyResponse | undefined {
    return this.assembly?.status
  }

  getAssemblyFiles(assemblyID: string): UppyFile<M, B>[] {
    return this.uppy.getFiles().filter((file) => {
      return file?.transloadit?.assembly === assemblyID
    })
  }
}

// Re-export type from @transloadit/types so callers can import it from the plugin package.
export type { AssemblyInstructionsInput } from '@transloadit/types'

// Low-level classes for advanced usage (e.g., creating assemblies without file uploads)
export { default as Assembly } from './Assembly.js'
export { AssemblyError, default as Client } from './Client.js'
export { COMPANION_ALLOWED_HOSTS, COMPANION_URL }
