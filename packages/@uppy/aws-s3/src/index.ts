import type { DefinePluginOpts, PluginOpts, Uppy } from '@uppy/core'
import type { RequestClient } from '@uppy/core/companion-client'
import type {
  Body,
  LocalUppyFile,
  Meta,
  RemoteUppyFile,
  UppyFile,
} from '@uppy/core/utils'

import type { UploadResult } from './S3Uploader.js'
import type S3Client from './s3-client/S3Client.js'
import type * as IT from './s3-client/types.js'

import { BasePlugin } from '@uppy/core'
import {
  filterFilesToEmitUploadStarted,
  filterFilesToUpload,
  getAllowedMetaFields,
  TaskQueue,
  toError,
} from '@uppy/core/utils'

import packageJson from '../package.json' with { type: 'json' }
import S3Uploader from './S3Uploader.js'
import S3Companion from './s3-client/CompanionS3.js'
import S3mini from './s3-client/S3mini.js'

// ============================================================================
// Types
// ============================================================================

/** Part information for multipart uploads */
export interface AwsS3Part {
  PartNumber?: number
  Size?: number
  ETag?: string
}

type PartUploadedCallback<M extends Meta, B extends Body> = (
  file: UppyFile<M, B>,
  part: { PartNumber: number; ETag: string },
) => void

declare module '@uppy/core' {
  export interface UppyEventMap<M extends Meta, B extends Body> {
    's3-multipart:part-uploaded': PartUploadedCallback<M, B>
  }
}

export type AwsS3Options<M extends Meta, B extends Body> = PluginOpts & {
  /**
   * Whether to use multipart uploads.
   * - `true`: Always use multipart
   * - `false`: Always use simple PUT
   * - `function`: Called with file, return true for multipart
   * Default: Use multipart for files > 100MB
   */
  shouldUseMultipart?: boolean | ((file: UppyFile<M, B>) => boolean)
  getChunkSize?: (file: { size: number }) => number
  allowedMetaFields?: string[] | boolean

  /**
   * Maximum number of concurrent requests to S3. Single-part uploads and the
   * parts of a multipart upload share this pool, so one large file uses up to
   * `limit` connections. Creating a multipart upload and listing its parts on
   * resume take a slot too; completing or aborting one does not. A remote
   * (Companion) upload takes one slot for its whole duration. `0` means
   * unlimited.
   *
   * Default: 6 — chosen to match the browser's HTTP/1.1 per-origin connection
   * limit. Most browsers allow 6 concurrent connections per host, so this
   * prevents queueing at the browser level while maximizing throughput.
   */
  limit?: number

  /**
   * Custom function to generate the S3 object key.
   * Default: `{randomId}-{filename}`
   */
  generateObjectKey?: (file: UppyFile<M, B>) => string
} & (
    | {
        /** S3 upload endpoint */
        s3Endpoint: string

        /** AWS region, required for signing */
        region?: string

        /**
         * Function to retrieve temporary credentials for client-side signing.
         * When provided, S3mini handles signing internally using SigV4.
         * Alternative to signRequest or endpoint.
         */
        getCredentials: IT.GetCredentialsFn
      }
    | {
        /**
         * Custom function to sign requests.
         * Called with one request, returns the presigned URL for it (see
         * `PresignedResponse` for the optional `key`, `headers` and `fields`).
         * Alternative to using Companion endpoint.
         */
        signRequest: IT.SignRequestFn
      }
    | {
        /** Companion URL if you want to use Companion for signing */
        companionEndpoint: string
      }
  )

// ============================================================================
// Constants
// ============================================================================

const MB = 1024 * 1024

const defaultOptions = {
  shouldUseMultipart: (file: UppyFile<any, any>) => (file.size || 0) > 100 * MB,
  allowedMetaFields: true,
  // 6 matches browser HTTP/1.1 per-origin connection limit
  limit: 6,
} satisfies Partial<AwsS3Options<any, any>>

type ResolvedAwsS3Options<M extends Meta, B extends Body> = DefinePluginOpts<
  AwsS3Options<M, B>,
  keyof typeof defaultOptions
>

const SIGNING_OPTION_KEYS = [
  'companionEndpoint',
  'getCredentials',
  's3Endpoint',
  'region',
  'signRequest',
] as const

// ============================================================================
// S3Uploader Types
// ============================================================================

export default class AwsS3<M extends Meta, B extends Body> extends BasePlugin<
  ResolvedAwsS3Options<M, B>,
  M,
  B
> {
  static VERSION = packageJson.version

  #s3Client!: S3Client
  #queue = new TaskQueue({ concurrency: this.opts.limit })
  #uploaders: Record<string, S3Uploader<M, B> | null> = {}

  constructor(uppy: Uppy<M, B>, opts: AwsS3Options<M, B>) {
    super(uppy, { ...defaultOptions, ...opts })
    this.type = 'uploader'
    this.id = this.opts.id || 'AwsS3'
  }

  override install(): void {
    this.#setResumableUploadsCapability(true)
    this.#s3Client = this.#createS3Client(this.opts)
    this.uppy.addUploader(this.#upload)
    this.uppy.on('cancel-all', this.#handleCancelAll)
  }

  override setOptions(newOpts: Partial<ResolvedAwsS3Options<M, B>>): void {
    if (!newOpts) {
      super.setOptions(newOpts)
      return
    }

    const optsUpdate = newOpts as Record<string, unknown>
    const hasSigningKey = SIGNING_OPTION_KEYS.some((key) =>
      Object.hasOwn(optsUpdate, key),
    )

    if (!hasSigningKey) {
      super.setOptions(newOpts)
      return
    }

    const hasCompanion = optsUpdate.companionEndpoint != null
    const hasCredentials = optsUpdate.getCredentials != null
    const hasSignRequest = optsUpdate.signRequest != null

    const activeModes =
      Number(hasCompanion) + Number(hasCredentials) + Number(hasSignRequest)
    if (activeModes > 1) {
      throw new TypeError(
        'Options `companionEndpoint`, `signRequest`, and `getCredentials` are mutually exclusive',
      )
    }

    const currentOpts = this.opts as Record<string, unknown>
    const nextOpts: Record<string, unknown> = { ...currentOpts }

    for (const [key, value] of Object.entries(optsUpdate)) {
      if ((SIGNING_OPTION_KEYS as readonly string[]).includes(key)) {
        if (value === undefined) {
          // Only apply an explicit `undefined` if the key is currently active
          // on `this.opts`; ignore `undefined` for inactive signing options.
          if (Object.hasOwn(currentOpts, key)) {
            delete nextOpts[key]
          }
        } else {
          nextOpts[key] = value
        }
      } else {
        nextOpts[key] = value
      }
    }

    if (hasCompanion) {
      delete nextOpts.getCredentials
      delete nextOpts.s3Endpoint
      delete nextOpts.region
      delete nextOpts.signRequest
    } else if (hasCredentials) {
      delete nextOpts.companionEndpoint
      delete nextOpts.signRequest
    } else if (hasSignRequest) {
      delete nextOpts.companionEndpoint
      delete nextOpts.getCredentials
      delete nextOpts.s3Endpoint
      delete nextOpts.region
    } else if (nextOpts.getCredentials == null) {
      // Ignore credential-only fields passed while in companion/signRequest mode
      // so they cannot linger and pollute a later switch to getCredentials.
      if (Object.hasOwn(optsUpdate, 's3Endpoint')) delete nextOpts.s3Endpoint
      if (Object.hasOwn(optsUpdate, 'region')) delete nextOpts.region
    }

    const signingChanged = SIGNING_OPTION_KEYS.some(
      (key) =>
        Object.hasOwn(nextOpts, key) !== Object.hasOwn(currentOpts, key) ||
        nextOpts[key] !== currentOpts[key],
    )

    const typedNextOpts = nextOpts as ResolvedAwsS3Options<M, B>
    if (!signingChanged) {
      const prevOpts = this.opts
      this.opts = typedNextOpts
      try {
        super.setOptions({})
      } catch (err) {
        this.opts = prevOpts
        throw err
      }
      return
    }

    const nextClient = this.#createS3Client(typedNextOpts)
    const prevOpts = this.opts
    const prevClient = this.#s3Client
    this.opts = typedNextOpts
    this.#s3Client = nextClient
    try {
      super.setOptions({})
    } catch (err) {
      this.opts = prevOpts
      this.#s3Client = prevClient
      throw err
    }
  }

  override uninstall(): void {
    this.#setResumableUploadsCapability(false)
    this.uppy.removeUploader(this.#upload)
    this.uppy.off('cancel-all', this.#handleCancelAll)
    this.#queue.clear()
    // Abort and clean up any in-flight uploads
    for (const [fileId, uploader] of Object.entries(this.#uploaders)) {
      const file = this.uppy.getFile(fileId)
      // Removed from an upload-success listener: the file is done, keep it.
      if (!uploader || file?.progress.uploadComplete) continue
      // Abort first, so an upload-error listener (which may remove or retry
      // the file) runs against an uploader that is already stopped.
      uploader.abort()
      if (!file) continue
      // abort() deletes the multipart upload in S3, so a retry of this file
      // must not try to resume it.
      this.uppy.setFileState(fileId, { s3Multipart: undefined })
      // The file stays in Uppy but never finished. Without an error the
      // settled upload would count it as successful.
      this.uppy.emit(
        'upload-error',
        this.uppy.getFile(fileId),
        new Error('Upload aborted: the AwsS3 plugin was removed'),
      )
    }
  }

  #setResumableUploadsCapability = (value: boolean): void => {
    const { capabilities } = this.uppy.getState()
    this.uppy.setState({
      capabilities: {
        ...capabilities,
        resumableUploads: value,
      },
    })
  }

  #handleCancelAll = (): void => {
    this.#setResumableUploadsCapability(true)
    this.#queue.clear()
  }

  // --------------------------------------------------------------------------
  // S3 Client Initialization
  // --------------------------------------------------------------------------

  #createS3Client(opts: ResolvedAwsS3Options<M, B>): S3Client {
    const rawOpts = opts as Record<string, unknown>
    const activeModes =
      Number(rawOpts.companionEndpoint != null) +
      Number(rawOpts.getCredentials != null) +
      Number(rawOpts.signRequest != null)
    if (activeModes > 1) {
      throw new TypeError(
        'Options `companionEndpoint`, `signRequest`, and `getCredentials` are mutually exclusive',
      )
    }

    if ('companionEndpoint' in opts && opts.companionEndpoint !== undefined) {
      if (typeof opts.companionEndpoint !== 'string') {
        throw new TypeError('companionEndpoint must be a string')
      }
      return new S3Companion({
        companionEndpoint: opts.companionEndpoint,
      })
    }
    if ('getCredentials' in opts && opts.getCredentials !== undefined) {
      if (typeof opts.s3Endpoint !== 'string') {
        throw new TypeError('s3Endpoint must be a string')
      }
      if (typeof opts.getCredentials !== 'function') {
        throw new TypeError('getCredentials must be a function')
      }
      if (opts.region !== undefined && typeof opts.region !== 'string') {
        throw new TypeError('region must be a string')
      }

      // Mode: Temporary credentials (client-side signing)
      return new S3mini({
        endpoint: opts.s3Endpoint,
        getCredentials: opts.getCredentials,
        region: opts.region,
      })
    }
    if ('signRequest' in opts && opts.signRequest !== undefined) {
      if (typeof opts.signRequest !== 'function') {
        throw new TypeError('signRequest must be a function')
      }
      // Mode: Custom signing function
      return new S3mini({
        signRequest: opts.signRequest,
      })
    }
    throw new TypeError(
      'One of options `companionEndpoint`, `signRequest`, or `getCredentials` is required',
    )
  }

  // --------------------------------------------------------------------------
  // Upload Entry Point
  // --------------------------------------------------------------------------

  #upload = async (fileIDs: string[]): Promise<void> => {
    if (fileIDs.length === 0) return

    const files = this.uppy.getFilesByIds(fileIDs)
    const filesToUpload = filterFilesToUpload(files)
    const filesToEmit = filterFilesToEmitUploadStarted(filesToUpload)

    this.uppy.emit('upload-start', filesToEmit)

    const promises = filesToUpload.map((file) => {
      if (file.isRemote) {
        // Remote uploads are queued internally by RequestClient.uploadRemoteFile()
        // via getQueue(), so no outer queue wrapping is needed here.
        return this.#uploadRemoteFile(file)
      }
      return this.#uploadLocalFile(file)
    })

    await Promise.allSettled(promises)
    // After the upload batch is done, restore resumable uploads capability.
    // It may have been set to false if there were remote files in this batch.
    // Skip it if the plugin was removed while the batch was running.
    if (this.uppy.getPlugin(this.id)) {
      this.#setResumableUploadsCapability(true)
    }
  }

  // --------------------------------------------------------------------------
  // Local File Upload
  // --------------------------------------------------------------------------

  async #uploadLocalFile(fileAtStart: LocalUppyFile<M, B>): Promise<void> {
    // An upload-start listener may have removed or changed the file just now.
    const file = this.uppy.getFile(fileAtStart.id) as
      | LocalUppyFile<M, B>
      | undefined
    if (!file) return

    let uploader: S3Uploader<M, B> | undefined
    try {
      return await new Promise((resolve, reject) => {
        // Create uploader (events are wired internally).
        // S3Uploader detects resume state from file.s3Multipart internally.
        uploader = new S3Uploader<M, B>({
          uppy: this.uppy,
          s3Client: this.#s3Client,
          queue: this.#queue,
          file,
          metadata: this.#getAllowedMeta(file),
          requestedKey: this.#generateKey(file),
          shouldUseMultipart: this.#shouldUseMultipart(file),
          getChunkSize: this.opts.getChunkSize,
          log: (...args) => this.uppy.log(...args),

          onProgress: (bytesUploaded, bytesTotal) => {
            this.uppy.emit('upload-progress', file, {
              uploadStarted: file.progress.uploadStarted ?? Date.now(),
              bytesUploaded,
              bytesTotal,
            })
          },

          onPartComplete: (part) => {
            this.uppy.emit('s3-multipart:part-uploaded', file, part)
          },

          onSuccess: (result: UploadResult) => {
            this.uppy.emit('upload-success', file, {
              status: 200,
              body: {
                location: result.location,
                key: result.key,
              } satisfies AwsBody as unknown as B,
              uploadURL: result.location,
            })
            resolve()
          },

          onError: (err) => {
            reject(err)
          },

          onAbort: () => {
            resolve() // Normal completion, not an error
          },
        })

        // Store uploader for external abort if needed
        this.#uploaders[file.id] = uploader

        // Start the upload
        uploader.start()
      })
    } catch (err) {
      // Also reached by errors thrown before the upload starts, e.g. no `crypto.randomUUID` outside a secure context
      this.uppy.emit('upload-error', file, toError(err))
      throw err
    } finally {
      // Clean up uploader instance after upload completes or fails. A retry
      // started from an upload-error listener may already have registered its
      // own uploader for this file, so only remove ours.
      if (this.#uploaders[file.id] === uploader) delete this.#uploaders[file.id]
    }
  }

  #shouldUseMultipart(file: UppyFile<M, B>): boolean {
    const { shouldUseMultipart } = this.opts
    if (typeof shouldUseMultipart === 'function') {
      return shouldUseMultipart(file)
    }
    if (typeof shouldUseMultipart === 'boolean') {
      return shouldUseMultipart
    }
    // Default: multipart for files > 100MB
    return (file.size ?? 0) > 100 * MB
  }

  #generateKey(file: UppyFile<M, B>): string {
    // in companion mode, no need to run the generateObjectKey function even if it's passed by the user,
    // because the key is generated on the server side and we need to remove the option to pass generateObjectKey in companion mode.
    if (
      'companionEndpoint' in this.opts &&
      this.opts.companionEndpoint != null
    ) {
      return file.name
    }
    return (
      this.opts.generateObjectKey?.(file) ??
      `${crypto.randomUUID()}-${file.name}`
    )
  }

  // --------------------------------------------------------------------------
  // Remote File Upload
  // --------------------------------------------------------------------------

  #getAllowedMeta(file: UppyFile<M, B>) {
    const allowedMetaFields = getAllowedMetaFields(
      this.opts.allowedMetaFields,
      file.meta,
    )
    return Object.fromEntries(
      allowedMetaFields.map((key) => [key, file.meta[key]]),
    )
  }

  /**
   * Builds the request body sent to Companion's provider get endpoint.
   * Tells Companion to use its server-side S3 upload path.
   */
  #getCompanionClientArgs(file: RemoteUppyFile<M, B>): Record<string, unknown> {
    return {
      ...file.remote.body,
      protocol: 's3-multipart',
      size: file.data.size,
      metadata: this.#getAllowedMeta(file),
    }
  }

  async #uploadRemoteFile(file: RemoteUppyFile<M, B>): Promise<void> {
    this.#setResumableUploadsCapability(false)

    const controller = new AbortController()

    const removedHandler = (removedFile: UppyFile<M, B>) => {
      if (removedFile.id === file.id) controller.abort()
    }
    this.uppy.on('file-removed', removedHandler)

    try {
      await this.uppy
        .getRequestClientForFile<RequestClient<M, B>>(file)
        .uploadRemoteFile(file, this.#getCompanionClientArgs(file), {
          signal: controller.signal,
          getQueue: () => this.#queue,
        })
    } finally {
      this.uppy.off('file-removed', removedHandler)
    }
  }
}

export type { AwsS3Options as AwsS3MultipartOptions }

/** Body type for AWS S3 upload responses */
export interface AwsBody extends Body {
  location: string
  /**
   * The key the object was stored under.
   *
   * For a single-part upload this is `fields.key` of a presigned POST, else
   * the `key` the signer returned, falling back to the one `generateObjectKey`
   * proposed. For a multipart upload it is the key S3 reports on complete. So
   * a `PUT` signer that relocates the object without returning a `key` is
   * reported accurately only for multipart uploads; return `key` from
   * `signRequest` to make both paths agree. If you can't change the signer,
   * use `location` (also the response's `uploadURL`), the URL the object was
   * actually uploaded to, and take the key from its path.
   */
  key: string
}

/** Persisted S3 multipart state for Golden Retriever resume support */
interface S3MultipartState {
  uploadId: string
  key: string
}

declare module '@uppy/core/utils' {
  export interface LocalUppyFile<M extends Meta, B extends Body> {
    s3Multipart?: S3MultipartState
  }
  export interface RemoteUppyFile<M extends Meta, B extends Body> {
    s3Multipart?: S3MultipartState
  }
}
