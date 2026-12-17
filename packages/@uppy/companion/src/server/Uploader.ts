import type { EventEmitter, Readable as NodeReadableStream } from 'node:stream'

import type { PutObjectCommandInput, S3Client } from '@aws-sdk/client-s3'
import type { OptionsOfTextResponseBody, Response } from 'got'
import type { Redis } from 'ioredis'

import type { CompanionRuntimeOptions } from '../types/companion-options.js'
import type { Request } from '../types/express.js'

import { randomUUID } from 'node:crypto'
import { on, once } from 'node:events'
import { createReadStream, createWriteStream, ReadStream } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { urlToHttpOptions } from 'node:url'

import { Upload } from '@aws-sdk/lib-storage'
import { FormDataEncoder } from 'form-data-encoder'
import { FormData } from 'formdata-node'
import got from 'got'
import throttle from 'lodash/throttle.js'
import tus from 'tus-js-client'
import validator from 'validator'

import emitter from './emitter/index.js'
import headerSanitize from './header-blacklist.js'
import { asRecord, isRecord, toError } from './helpers/type-guards.js'
import {
  getBucket,
  hasEmptyQuery,
  hasUploadUrlMatch,
  jsonStringify,
  rfc2047EncodeMetadata,
  s3WriteParams,
  truncateFilename,
} from './helpers/utils.js'
import * as logger from './logger.js'
import * as redis from './redis.js'

// Need to limit length or we can get
// "MetadataTooLarge: Your metadata headers exceed the maximum allowed metadata size" in tus / S3
const DEFAULT_FIELD_NAME = 'files[]'
const PROTOCOLS = Object.freeze({
  multipart: 'multipart',
  s3Multipart: 's3-multipart',
  tus: 'tus',
})

type UploadProtocol = (typeof PROTOCOLS)[keyof typeof PROTOCOLS]

type Metadata = Record<string, unknown> & { name?: string; type?: string }

type UploaderOptions = {
  endpoint?: string
  uploadUrl?: string
  protocol?: UploadProtocol
  size?: number
  fieldname?: string
  pathPrefix: string
  s3?: { client: S3Client; options: CompanionRuntimeOptions['s3'] } | null
  metadata: Metadata
  companionOptions: Pick<
    CompanionRuntimeOptions,
    | 'uploadUrls'
    | 'uploadHeaders'
    | 'maxFileSize'
    | 'maxFilenameLength'
    | 'tusDeferredUploadLength'
  > & {
    streamingUpload?: CompanionRuntimeOptions['streamingUpload'] | undefined
  }
  storage?: Redis | null
  headers?: Record<string, unknown>
  httpMethod?: string
  useFormData?: boolean
  chunkSize?: number
  providerName?: string
}

export interface ProgressPayload {
  progress: string
  bytesUploaded: number
  bytesTotal: number
}

export interface UploadExtraDataResponse {
  status?: number | undefined
  statusText?: string | undefined
  responseText?: string
  headers?: Record<string, unknown>
}

export interface UploadExtraData {
  response: UploadExtraDataResponse
  bytesUploaded?: number
}

export interface UploadResult {
  url: string | null
  extraData?: UploadExtraData | undefined
}

function isJson(text: unknown): text is string {
  if (typeof text !== 'string' || text === '') return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function exceedsMaxFileSize(
  maxFileSize: number | undefined,
  size: number | undefined,
): boolean {
  return maxFileSize !== undefined && size !== undefined && size > maxFileSize
}

// Only what the client reads (RequestClient.ts). A serialised error can carry
// request options, headers and streams from this and other users' uploads.
// Apps read a failed multipart upload's destination answer as
// err.cause.extraData: pass on those fields of it, and nothing else.
export function toClientError(err: unknown): {
  name: string
  message: string
  extraData?: UploadExtraDataResponse
} {
  const error = toError(err)
  const extraData = Reflect.get(error, 'extraData')
  if (!isRecord(extraData)) return { name: error.name, message: error.message }
  const { status, statusText, responseText, headers } = extraData
  return {
    name: error.name,
    message: error.message,
    extraData: {
      ...(typeof status === 'number' && { status }),
      ...(typeof statusText === 'string' && { statusText }),
      ...(typeof responseText === 'string' && { responseText }),
      ...(isRecord(headers) && {
        headers: Object.fromEntries(
          Object.entries(headers).filter(([, v]) => typeof v === 'string'),
        ),
      }),
    },
  }
}

export class ValidationError extends Error {
  override name = 'ValidationError'
}

/** A request Companion refuses before sending it: retrying it gets the same. */
class RefusedRequestError extends Error {}

function parseTusDestination(value: string, base?: string): URL {
  try {
    const url = new URL(value, base)
    // Like new URL(), trim only C0 controls and space at the edges.
    let start = 0
    let end = value.length
    while (start < end && value.charCodeAt(start) <= 0x20) start++
    while (end > start && value.charCodeAt(end - 1) <= 0x20) end--
    const trimmed = value.slice(start, end)
    const input = trimmed.replace(/[\r\n\t]/g, '').replaceAll('\\', '/')
    // Skip extra slashes before the authority. Escapes in paths are fine.
    const rest = input.replace(/^https?:/i, '')
    const hasAuthority =
      rest.startsWith('//') ||
      (rest !== input && (!base || new URL(base).protocol !== url.protocol))
    const authority = hasAuthority
      ? (/^\/*([^/?#]*)/.exec(rest)?.[1] ?? '')
      : ''
    const host = authority.slice(authority.lastIndexOf('@') + 1)
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname &&
      // Count the entire hostname, including a final dot.
      url.hostname.length <= 253 &&
      !host.includes('%')
    )
      return url
  } catch {
    // Report invalid destinations through the same non-retryable error.
  }
  throw new RefusedRequestError('Invalid tus destination hostname')
}

// The Node stack gives request options precedence over its own URL parser.
// Supply the same WHATWG destination we check, including absent auth and port,
// and keep tus-js-client's streaming, progress and cancellation behavior.
const tusHttpStack: tus.HttpStack = {
  getName: () => 'CompanionHttpStack',
  createRequest(method, value) {
    try {
      const url = parseTusDestination(value)
      const options = urlToHttpOptions(url)
      if (hasEmptyQuery(url)) options.path = `${url.pathname}?`
      return new tus.DefaultHttpStack({
        ...options,
        host: options.hostname,
        port: options.port,
        auth: options.auth,
      }).createRequest(method, url.href)
    } catch {
      // Creation is synchronous. Let onBeforeRequest refuse the empty URL
      // on the normal async error path, before the transport can send it.
      return tus.defaultOptions.httpStack.createRequest(method, '')
    }
  },
}

/**
 * Validates the upload options and returns the destination URLs normalized
 * through WHATWG URL serialization.
 *
 * The allowlist check parsed the URL with `new URL()` while the raw string
 * went on to tus-js-client / Node, which parse with legacy `url.parse()`. The
 * two disagree on some spellings (`http://\\x@host/`), so a destination could
 * pass the check as one host and be connected as another. Checking and
 * connecting with the same normalized string removes the gap; it also
 * resolves `..` segments before a path-anchored RegExp entry sees them.
 */
function validateOptions(
  options: UploaderOptions,
): Pick<UploaderOptions, 'endpoint' | 'uploadUrl'> {
  // validate HTTP Method (optional)
  if (options.httpMethod) {
    if (typeof options.httpMethod !== 'string') {
      throw new ValidationError('unsupported HTTP METHOD specified')
    }

    const method = options.httpMethod.toUpperCase()
    if (method !== 'PUT' && method !== 'POST') {
      throw new ValidationError('unsupported HTTP METHOD specified')
    }
  }

  if (exceedsMaxFileSize(options.companionOptions.maxFileSize, options.size)) {
    throw new ValidationError('maxFileSize exceeded')
  }

  // validate fieldname (optional)
  if (options.fieldname != null && typeof options.fieldname !== 'string') {
    throw new ValidationError('fieldname must be a string')
  }

  // validate metadata (optional)
  if (options.metadata != null && typeof options.metadata !== 'object') {
    throw new ValidationError('metadata must be an object')
  }

  // validate headers (optional)
  if (options.headers != null && typeof options.headers !== 'object') {
    throw new ValidationError('headers must be an object')
  }

  // validate protocol (optional)
  if (
    options.protocol &&
    !Object.values(PROTOCOLS).includes(options.protocol)
  ) {
    throw new ValidationError('unsupported protocol specified')
  }

  if (options.chunkSize != null && typeof options.chunkSize !== 'number') {
    throw new ValidationError('incorrect chunkSize')
  }

  // s3 uploads don't require upload destination
  // validation, because the destination is determined
  // by the server's s3 config
  if (options.protocol === PROTOCOLS.s3Multipart) return {}

  if (!options.endpoint && !options.uploadUrl) {
    throw new ValidationError('no destination specified')
  }

  const normalizeUrl = (url: string | undefined): string | undefined => {
    if (url == null) return undefined
    const validatorOpts = { require_protocol: true, require_tld: false }
    if (!validator.isURL(url, validatorOpts)) {
      throw new ValidationError('invalid destination url')
    }
    let normalized: string
    try {
      normalized = new URL(url).href
    } catch {
      throw new ValidationError('invalid destination url')
    }

    const allowedUrls = options.companionOptions.uploadUrls
    if (allowedUrls && !hasUploadUrlMatch(normalized, allowedUrls)) {
      throw new ValidationError(
        'upload destination does not match any allowed destinations',
      )
    }
    return normalized
  }

  const endpoint = normalizeUrl(options.endpoint)
  const uploadUrl = normalizeUrl(options.uploadUrl)
  return {
    ...(endpoint != null && { endpoint }),
    ...(uploadUrl != null && { uploadUrl }),
  }
}

/** tus-js-client keeps an upload URL as url-parse formats it; compare the WHATWG form. */
function whatwgUrl(url: string): string {
  try {
    return new URL(url).href
  } catch {
    return url
  }
}

/**
 * Passes a one-shot body stream through a byte count. `check` gets the count
 * so far after each chunk, and once more with `ended` when the source ends;
 * an error it returns fails the stream before that chunk is passed on.
 * Destroying the returned stream destroys the source too.
 */
function countBytes(
  stream: NodeReadableStream,
  check: (seen: number, ended: boolean) => Error | undefined,
): NodeReadableStream {
  let seen = 0
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length
      const err = check(seen, false)
      if (err) {
        cb(err)
        return
      }
      cb(null, chunk)
    },
    flush(cb) {
      cb(check(seen, true))
    },
  })
  // A request can fail during setup, before it takes ownership of the body.
  // Leave the error available to consumers even if none ever attach.
  counter.on('error', () => {})
  stream.on('error', (err) => counter.destroy(err))
  counter.once('close', () => stream.destroy())
  stream.pipe(counter)
  // Keep the output paused until the upload consumes it: a progress 'data'
  // listener attached first would make it flow, and the bytes would be gone
  // before a lazily read body (FormData) gets to them.
  counter.pause()
  return counter
}

/**
 * Caps a one-shot body stream at the announced Content-Length. got sends the
 * length we set and pipes the stream; nothing stopped surplus bytes going out
 * on the same keep-alive socket (the destination read them as the next
 * request) or caught a body that ended early (the destination waited). Fail
 * the upload on either mismatch before the extra bytes are written.
 */
function limitToAnnouncedSize(
  stream: NodeReadableStream,
  size: number,
  onFramingError: (err: Error) => void,
): NodeReadableStream {
  return countBytes(stream, (seen, ended) => {
    let err: Error | undefined
    if (seen > size) {
      err = new Error(`source sent more than the announced ${size} bytes`)
    } else if (ended && seen < size) {
      err = new Error(`source sent ${seen} of the announced ${size} bytes`)
    }
    if (err) onFramingError(err)
    return err
  })
}

// A tus transfer keeps up to a whole chunk of the source in memory, so one that
// stops moving must not wait forever.
export const STALL_TIMEOUT_MS = 2 * 60 * 1000
export const PAUSED_TIMEOUT_MS = 10 * 60 * 1000
// lib-storage reports S3 progress only when a whole part is stored, so an S3
// upload may go this long without progress for each byte of its parts in flight.
const MIN_S3_BYTES_PER_SECOND = 64 * 1024
// lib-storage's defaults
const S3_MIN_PART_SIZE = 5 * 1024 * 1024
const S3_MAX_PARTS = 10_000
const S3_QUEUE_SIZE = 4

const states = {
  idle: 'idle',
  uploading: 'uploading',
  paused: 'paused',
  done: 'done',
}

export default class Uploader {
  static FILE_NAME_PREFIX = 'uppy-file'

  static STORAGE_PREFIX = 'companion'

  /** Temp files an Uploader in this process still uses; see jobs.ts. */
  static #tmpFilesInUse = new Set<string>()

  static isTmpFileInUse(fileName: string): boolean {
    return Uploader.#tmpFilesInUse.has(fileName)
  }

  storage: Redis | null | undefined

  providerName: string | undefined

  options: UploaderOptions

  token: string

  fileName: string

  size: number | undefined

  uploadFileName: string

  downloadedBytes: number

  readStream: NodeReadableStream | null

  tmpPath: string | null

  tus: tus.Upload | null

  fieldname: string

  metadata: Metadata

  throttledEmitProgress: (dataToEmit: {
    action: string
    payload: ProgressPayload
  }) => void

  /**
   * Uploads file to destination based on the supplied protocol (tus, s3-multipart, multipart)
   * For tus uploads, the deferredLength option is enabled, because file size value can be unreliable
   * for some providers.
   *
   * @param optionsIn
   */
  constructor(optionsIn: UploaderOptions) {
    const destinations = validateOptions(optionsIn)

    // Header names are case-insensitive: drop every client spelling of a
    // header the operator fixed, or a differently cased copy would win. A
    // client must not set forwarding headers either: the upload server builds
    // its Location URLs from them. The operator's uploadHeaders may.
    const { uploadHeaders } = optionsIn.companionOptions
    const fixedNames = new Set(
      Object.keys(uploadHeaders ?? {}).map((name) => name.toLowerCase()),
    )
    const isForwarding = (name: string) =>
      /^(?:forwarded|x-forwarded-.*|x-http-method-override|x-http-method|x-method-override)$/i.test(
        name,
      )
    if (fixedNames.has('authorization')) {
      for (const name of ['endpoint', 'uploadUrl'] as const) {
        const value = destinations[name]
        if (value == null) continue
        const url = new URL(value)
        url.username = ''
        url.password = ''
        destinations[name] = url.href
      }
    }
    const options = {
      ...optionsIn,
      ...destinations,
      headers: {
        ...Object.fromEntries(
          Object.entries(optionsIn.headers ?? {}).filter(
            ([name]) =>
              !fixedNames.has(name.toLowerCase()) && !isForwarding(name),
          ),
        ),
        ...uploadHeaders,
      },
    } satisfies UploaderOptions

    this.providerName = options.providerName
    this.options = options
    this.token = randomUUID()
    this.fileName = `${Uploader.FILE_NAME_PREFIX}-${this.token}`
    const metadata = {
      ...(this.providerName != null && { provider: this.providerName }),
      ...(options.metadata || {}), // allow user to override provider
    }
    this.metadata = metadata
    this.fieldname = options.fieldname || DEFAULT_FIELD_NAME
    this.size = options.size
    const { maxFilenameLength } = options.companionOptions

    // Define upload file name
    this.uploadFileName = truncateFilename(
      metadata.name || this.fileName,
      maxFilenameLength,
    )

    this.storage = options.storage

    this.downloadedBytes = 0

    this.readStream = null
    this.tmpPath = null
    this.tus = null

    if (this.options.protocol === PROTOCOLS.tus) {
      emitter().on(`pause:${this.token}`, () => {
        logger.debug('Received from client: pause', 'uploader', this.shortToken)
        if (this.#uploadState !== states.uploading) return
        this.#uploadState = states.paused
        this.#pausedAt = Date.now()
        this.#scheduleTusControl()
      })

      emitter().on(`resume:${this.token}`, () => {
        logger.debug(
          'Received from client: resume',
          'uploader',
          this.shortToken,
        )
        if (this.#uploadState !== states.paused) return
        this.#uploadState = states.uploading
        this.#scheduleTusControl()
      })
    }

    emitter().on(`cancel:${this.token}`, () => {
      logger.debug('Received from client: cancel', 'uploader', this.shortToken)
      if (this.tus) {
        this.#abortTus(
          this.tus.url != null &&
            whatwgUrl(this.tus.url) === this.#createdTusUrl,
        )
      }
      this.#canceled = true
      this.abortReadStream(new Error('Canceled'))
    })

    this.throttledEmitProgress = throttle(
      (dataToEmit: { action: string; payload: ProgressPayload }) => {
        const {
          payload: { bytesUploaded, bytesTotal, progress },
        } = dataToEmit
        logger.debug(
          `${bytesUploaded} ${bytesTotal} ${progress}%`,
          'uploader.total.progress',
          this.shortToken,
        )
        this.saveState(dataToEmit)
        emitter().emit(this.token, dataToEmit)
      },
      1000,
      { trailing: false },
    )
  }

  #uploadState = states.idle

  #canceled = false

  #createdTusUrl: string | undefined

  #tusStarted = false

  #tusStartPending = false

  #tusControlQueued = false

  #tusAborting = false

  #scheduleTusControl(): void {
    if (this.#tusControlQueued) return
    this.#tusControlQueued = true
    // ws delivers a whole read's frames synchronously. Reconcile their final
    // state once, rather than scheduling a tus start for every resume frame.
    queueMicrotask(() => {
      this.#tusControlQueued = false
      if (!this.tus || this.#tusAborting) return
      if (this.#uploadState === states.uploading && !this.#tusStarted) {
        this.#tusStarted = true
        this.#tusStartPending = true
        this.tus.start()
      } else if (
        this.#uploadState === states.paused &&
        this.#tusStarted &&
        !this.#tusStartPending
      ) {
        this.#tusAborting = true
        this.tus
          .abort()
          .catch((err) => this.abortReadStream(toError(err)))
          .finally(() => {
            this.#tusStarted = false
            this.#tusAborting = false
            this.#scheduleTusControl()
          })
      }
    })
  }

  #pausedAt = 0

  #lastBytesUploaded = 0

  /** Rejects the upload in progress; see uploadStream. */
  #rejectUpload: ((err: Error) => void) | undefined

  /** An upload request has been sent and its response has not arrived yet. */
  #requestPending = false

  /** How long a pending request may go without progress. */
  #requestPendingLimitMs = PAUSED_TIMEOUT_MS

  /** Stops the multipart or S3 request in flight. */
  #abortRequest: (() => void) | undefined

  /** When the transfer last moved: a request, a response, or progress. */
  #activityAt = 0

  /**
   * Abandons a transfer that has been paused (only tus pauses) for
   * PAUSED_TIMEOUT_MS, or that made no progress, neither reading the source nor
   * sending, for STALL_TIMEOUT_MS. A source that keeps trickling in counts as
   * progress. Samples are STALL_TIMEOUT_MS apart, so a stall is caught after
   * 2-4 minutes and a pause after 10-12.
   *
   * readableLength sees the source being read because tus-js-client reads
   * the stream with read(chunkSize): bytes wait in this stream's buffer until a
   * whole chunk is there, instead of being copied out as they arrive.
   *
   * Once a chunk or body is sent, neither number moves until the server has
   * stored it, which can take minutes, so while an upload request is in flight
   * (any protocol) the limit is PAUSED_TIMEOUT_MS instead. Neither
   * tus-js-client nor our multipart and S3 uploads have a request timeout, so
   * this is also what ends a request the server never answers. A multipart
   * upload is one request from start to finish, and an S3 upload counts as one
   * from its first part to its completion, so both always get the longer limit
   * (more for S3 with large parts): the shorter one only applies to tus.
   */
  #watchTransfer(): () => void {
    let last: string | undefined
    const timer = setInterval(() => {
      if (this.#uploadState === states.paused) {
        last = undefined
        if (Date.now() - this.#pausedAt < PAUSED_TIMEOUT_MS) return
        this.abortReadStream(new Error('Upload was paused for too long'))
        return
      }
      const now = `${this.downloadedBytes}:${this.#lastBytesUploaded}:${this.readStream?.readableLength}`
      if (now !== last) {
        last = now
        this.#activityAt = Date.now()
        return
      }
      const limit = this.#requestPending
        ? this.#requestPendingLimitMs
        : STALL_TIMEOUT_MS
      if (Date.now() - this.#activityAt < limit) return
      this.tus?.abort().catch(() => {})
      this.abortReadStream(new Error('Upload stalled'))
    }, STALL_TIMEOUT_MS)
    timer.unref()
    return () => clearInterval(timer)
  }

  /**
   * uploadUrls is checked once, on the endpoint the client named. The tus
   * server's creation response can then point the upload at a different
   * absolute URL (e.g. via a client-chosen X-Forwarded-Host), and got would
   * follow a multipart redirect, with no further check. Re-check every URL we
   * are about to connect to.
   */
  #assertAllowedDestination(url: string): void {
    const allowedUrls = this.options.companionOptions.uploadUrls
    if (allowedUrls && !hasUploadUrlMatch(url, allowedUrls)) {
      throw new RefusedRequestError(
        'upload URL does not match any allowed destinations',
      )
    }
  }

  abortReadStream(err: Error): void {
    this.#uploadState = states.done
    if (this.readStream) this.readStream.destroy(err)
    // A request whose body was sent no longer reads the stream, so stop it too:
    // it must not finish after the client was told the upload failed.
    this.#abortRequest?.()
    // A stream that already ended emits no 'error', so settle the upload here.
    this.#rejectUpload?.(err)
  }

  _getUploadProtocol(): UploadProtocol {
    return this.options.protocol || PROTOCOLS.multipart
  }

  _uploadByProtocol(
    req: Request,
    stream: NodeReadableStream,
  ): Promise<UploadResult> {
    const protocol = this._getUploadProtocol()

    switch (protocol) {
      case PROTOCOLS.multipart:
        return this.#uploadMultipart(stream)
      case PROTOCOLS.s3Multipart:
        return this.#uploadS3Multipart(stream, req)
      case PROTOCOLS.tus:
        return this.#uploadTus(stream)
      default:
        throw new Error('Invalid protocol')
    }
  }

  async _downloadStreamAsFile(stream: NodeReadableStream): Promise<void> {
    this.tmpPath = join(this.options.pathPrefix, this.fileName)
    Uploader.#tmpFilesInUse.add(this.fileName)

    logger.debug('fully downloading file', 'uploader.download', this.shortToken)
    const writeStream = createWriteStream(this.tmpPath)

    const onData = (chunk: Buffer | string) => {
      const len =
        typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
      this.downloadedBytes += len
      if (
        exceedsMaxFileSize(
          this.options.companionOptions.maxFileSize,
          this.downloadedBytes,
        )
      ) {
        this.abortReadStream(new Error('maxFileSize exceeded'))
      }
      this.onProgress(0, undefined)
    }

    stream.on('data', onData)

    await pipeline(stream, writeStream)
    logger.debug(
      'finished fully downloading file',
      'uploader.download',
      this.shortToken,
    )

    const { size } = await stat(this.tmpPath)

    this.size = size

    // Canceled meanwhile: nothing will read the file, so don't open it.
    if (this.#uploadState === states.done) return

    const fileStream = createReadStream(this.tmpPath)
    // uploadStream fails the upload on this stream's errors; this keeps one
    // outside that window (the file deleted under us) from exiting the process.
    fileStream.on('error', (err) => {
      logger.debug(err, 'uploader.download.tmpfile', this.shortToken)
    })
    this.readStream = fileStream
  }

  _canStream(): boolean {
    return !!this.options.companionOptions.streamingUpload
  }

  async uploadStream(
    stream: NodeReadableStream,
    req: Request,
  ): Promise<UploadResult | undefined> {
    let stopWatching: (() => void) | undefined
    try {
      if (this.#uploadState !== states.idle)
        throw new Error('Can only start an upload in the idle state')
      if (this.readStream) throw new Error('Already uploading')

      this.#uploadState = states.uploading

      this.readStream = stream
      stopWatching = this.#watchTransfer()

      if (!this._canStream()) {
        logger.debug(
          'need to download the whole file first',
          'controller.get.provider.size',
          this.shortToken,
        )
        // Some streams need to be downloaded entirely first, because we don't know their size from the provider
        // This is true for zoom and drive (exported files) or some URL downloads.
        // The stream will then typically come from a "Transfer-Encoding: chunked" response
        await this._downloadStreamAsFile(this.readStream)
      }
      // A tus upload paused while we downloaded goes on paused: resume starts
      // it, and the paused timeout abandons it, as during a transfer.
      if (this.#uploadState === states.done) return undefined

      let activeStream = this.readStream
      if (!activeStream) throw new Error('No readable stream available')
      if (activeStream.destroyed) {
        // The download errored or closed while we waited for the client's
        // socket; surface that instead of reading from a dead stream.
        throw (
          activeStream.errored ??
          new Error('Download stream closed before the upload started')
        )
      }

      const { maxFileSize } = this.options.companionOptions
      if (this._canStream() && maxFileSize != null) {
        // validateOptions could only check the size the source announced,
        // which it may omit or understate. Count the bytes that arrive, as
        // _downloadStreamAsFile does.
        activeStream = countBytes(activeStream, (seen) => {
          if (!exceedsMaxFileSize(maxFileSize, seen)) return undefined
          const err = new Error('maxFileSize exceeded')
          this.abortReadStream(err)
          return err
        })
        // The stream tus reads from, as the stall watcher expects.
        this.readStream = activeStream
      }

      const { url, extraData } = await Promise.race([
        this._uploadByProtocol(req, activeStream),
        // If we don't handle stream errors, we get unhandled error in node.
        new Promise<never>((_resolve, reject) =>
          activeStream.on('error', reject),
        ),
        new Promise<never>((_resolve, reject) => {
          this.#rejectUpload = reject
        }),
      ])
      return { url, extraData }
    } finally {
      stopWatching?.()
      this.#rejectUpload = undefined
      this.#uploadState = states.done
      logger.debug('cleanup', this.shortToken)
      if (this.readStream && !this.readStream.destroyed)
        this.readStream.destroy()
      // Ownership starts at the call boundary, including a cancel before idle.
      if (!stream.destroyed) stream.destroy()
      await this.tryDeleteTmpPath()
    }
  }

  async tryDeleteTmpPath(): Promise<void> {
    if (!this.tmpPath) return
    try {
      await unlink(this.tmpPath)
    } catch (err) {
      // The file may never have been created (e.g. canceled before download)
      if (!(isRecord(err) && err['code'] === 'ENOENT')) {
        // Not the error itself: its message and stack name the path, which
        // holds the full upload token.
        const code = isRecord(err) ? err['code'] : undefined
        const kind = typeof code === 'string' ? code : toError(err).name
        logger.warn(
          `Could not delete the temp file: ${kind}`,
          'uploader.cleanup.error',
          this.shortToken,
        )
      }
    }
    Uploader.#tmpFilesInUse.delete(this.fileName)
  }

  #abortTus(shouldTerminate: boolean): void {
    this.tus?.abort(shouldTerminate).catch((err) => {
      // a tus DetailedError holds the request, upload headers included
      const { name, message } = toError(err)
      logger.warn(
        `${name}: ${message}`,
        'uploader.tus.abort.error',
        this.shortToken,
      )
    })
  }

  async tryUploadStream(
    stream: NodeReadableStream,
    req: Request,
  ): Promise<void> {
    try {
      emitter().emit('upload-start', { token: this.token })

      const ret = await this.uploadStream(stream, req)
      if (!ret) return
      const { url, extraData } = ret
      this.#emitSuccess(url, extraData)
    } catch (err) {
      if (this.#canceled) {
        logger.error('Aborted upload', 'uploader.aborted', this.shortToken)
        return
      }
      logger.error(err, 'uploader.error', this.shortToken)
      this.#emitError(err)
    } finally {
      this.removeEmitterListeners()
    }
  }

  /**
   * Remove the process-wide emitter listeners this Uploader registered in its
   * constructor. tryUploadStream does this in its finally, but an import whose
   * client socket never connects never reaches tryUploadStream, so the caller
   * must call this to avoid leaking the listeners (and the Uploader they close
   * over) for the life of the process.
   */
  removeEmitterListeners(): void {
    emitter().removeAllListeners(`pause:${this.token}`)
    emitter().removeAllListeners(`resume:${this.token}`)
    emitter().removeAllListeners(`cancel:${this.token}`)
  }

  /**
   * returns a substring of the token. Used as traceId for logging
   * we avoid using the entire token because this is meant to be a short term
   * access token between uppy client and companion websocket
   */
  static shortenToken(token: string): string {
    return token.substring(0, 8)
  }

  static reqToOptions(req: Request, size: number | undefined): UploaderOptions {
    const body = asRecord(req.body)

    const useFormDataValue = body['useFormData']
    const useFormData =
      typeof useFormDataValue === 'boolean' ? useFormDataValue : true

    const headers = body['headers']
    if (headers != null && !isRecord(headers)) {
      throw new ValidationError('headers must be an object')
    }

    const metadataValue = body['metadata']
    if (metadataValue != null && !isRecord(metadataValue)) {
      throw new ValidationError('metadata must be an object')
    }
    const metadata = metadataValue ?? {}

    const httpMethod = body['httpMethod']
    if (httpMethod != null && typeof httpMethod !== 'string') {
      throw new ValidationError('unsupported HTTP METHOD specified')
    }

    const protocolValue = body['protocol']
    let protocol: UploadProtocol | undefined
    if (protocolValue != null) {
      if (typeof protocolValue !== 'string')
        throw new ValidationError('unsupported protocol specified')
      if (
        protocolValue === PROTOCOLS.multipart ||
        protocolValue === PROTOCOLS.s3Multipart ||
        protocolValue === PROTOCOLS.tus
      ) {
        protocol = protocolValue
      } else {
        throw new ValidationError('unsupported protocol specified')
      }
    }

    const endpoint = body['endpoint']
    if (endpoint != null && typeof endpoint !== 'string') {
      throw new ValidationError('invalid destination url')
    }

    const uploadUrl = body['uploadUrl']
    if (uploadUrl != null && typeof uploadUrl !== 'string') {
      throw new ValidationError('invalid destination url')
    }

    const fieldname = body['fieldname']
    if (fieldname != null && typeof fieldname !== 'string') {
      throw new ValidationError('fieldname must be a string')
    }

    const companionOptions = req.companion.options
    const { filePath } = companionOptions
    const chunkSizeValue = companionOptions['chunkSize']
    const chunkSize =
      typeof chunkSizeValue === 'number' ? chunkSizeValue : undefined

    const storage = redis.client()

    return {
      // Client provided info (must be validated and not blindly trusted):
      ...(headers != null && { headers }),
      ...(httpMethod != null && { httpMethod }),
      ...(protocol != null && { protocol }),
      ...(endpoint != null && { endpoint }),
      ...(uploadUrl != null && { uploadUrl }),
      ...(fieldname != null && { fieldname }),
      useFormData,
      metadata,

      ...(req.companion.providerName != null && {
        providerName: req.companion.providerName,
      }),

      // Info coming from companion server configuration:
      ...(size != null && { size }),
      companionOptions,
      pathPrefix: filePath,
      ...(storage != null && { storage }),
      s3: req.companion.s3Client
        ? {
            client: req.companion.s3Client,
            options: companionOptions.s3,
          }
        : null,
      ...(chunkSize != null && { chunkSize }),
    }
  }

  /**
   * returns a substring of the token. Used as traceId for logging
   * we avoid using the entire token because this is meant to be a short term
   * access token between uppy client and companion websocket
   */
  get shortToken() {
    return Uploader.shortenToken(this.token)
  }

  async awaitReady(timeout: number): Promise<void> {
    logger.debug(
      'waiting for socket connection',
      'uploader.socket.wait',
      this.shortToken,
    )

    const eventName = `connection:${this.token}`
    await once(emitter() as EventEmitter, eventName, {
      signal: AbortSignal.timeout(timeout),
    })

    logger.debug(
      'socket connection received',
      'uploader.socket.wait',
      this.shortToken,
    )
  }

  /**
   * Persist the latest upload state to Redis so a reconnecting client can resume.
   */
  saveState(state: { action: string; payload: unknown }): void {
    if (!this.storage) return
    // make sure the keys get cleaned up.
    // We don't need more than 10 minutes because progress events should make sure that it doesn't expire before the upload is done.
    // assume that after the upload is done, we don't need it around for long
    // https://github.com/transloadit/uppy/issues/3748
    // https://github.com/transloadit/api2/pull/8345#pullrequestreview-4552806932
    const keyExpirySec = 60 * 10
    const redisKey = `${Uploader.STORAGE_PREFIX}:${this.token}`
    this.storage
      .set(redisKey, jsonStringify(state), 'EX', keyExpirySec)
      .catch(() => {
        logger.error(
          'Unable to persist upload progress',
          'uploader.redis.error',
          this.shortToken,
        )
      })
  }

  onProgress(
    bytesUploaded = 0,
    bytesTotalIn: number | null | undefined = 0,
  ): void {
    this.#lastBytesUploaded = bytesUploaded
    const bytesTotal = bytesTotalIn || this.size || 0

    // If fully downloading before uploading, combine downloaded and uploaded bytes
    // This will make sure that the user sees half of the progress before upload starts (while downloading)
    let combinedBytes = bytesUploaded
    if (!this._canStream()) {
      combinedBytes = Math.floor(
        (combinedBytes + (this.downloadedBytes || 0)) / 2,
      )
    }

    // Prevent divide by zero
    let percentage = 0
    if (bytesTotal > 0)
      percentage = Math.min(
        Math.max(0, (combinedBytes / bytesTotal) * 100),
        100,
      )

    const formattedPercentage = percentage.toFixed(2)

    if (this.#uploadState !== states.uploading) {
      return
    }

    const payload = {
      progress: formattedPercentage,
      bytesUploaded: combinedBytes,
      bytesTotal,
    }
    const dataToEmit = {
      action: 'progress',
      payload,
    }

    // avoid flooding the client (and log) with progress events.
    // flooding will cause reduced performance and possibly network issues
    this.throttledEmitProgress(dataToEmit)
  }

  #emitSuccess(
    url: string | null,
    extraData: UploadExtraData | undefined,
  ): void {
    const emitData = {
      action: 'success',
      payload: { ...extraData, complete: true, url },
    }
    this.saveState(emitData)
    emitter().emit(this.token, emitData)
  }

  #emitError(err: unknown): void {
    const dataToEmit = {
      action: 'error',
      payload: { error: toClientError(err) },
    }
    this.saveState(dataToEmit)
    emitter().emit(this.token, dataToEmit)
  }

  /**
   * start the tus upload
   */
  async #uploadTus(stream: NodeReadableStream): Promise<UploadResult> {
    const uploader = this
    const isFileStream = stream instanceof ReadStream
    const deferred =
      !isFileStream && this.options.companionOptions.tusDeferredUploadLength

    // Check a listing before creation. A resume can finish on HEAD alone.
    const listing = this.providerName === 'webdav' && !this.options.uploadUrl
    if (deferred && (this.size == null || listing) && !stream.readableLength) {
      if (stream.readable) {
        const close = ['end', 'close']
        for await (const _ of on(stream, 'readable', { close })) {
          if (stream.readableLength) break
          stream.read(0)
        }
      }
      if (stream.readableEnded) this.size = 0
      else if (!stream.readableLength)
        throw stream.errored ?? new Error('Download closed before reading')
    }
    const emptyFile = this.size === 0
    // Both a clean EOF and a saved file can give us a new size.
    if (this.options.size != null && emptyFile !== (this.options.size === 0)) {
      throw new Error('Download and reported size disagree on an empty file')
    }
    if (emptyFile) {
      // tus completes a zero-length upload on creation without reading the
      // source. Check for unexpected data and decoding errors before that.
      for await (const chunk of stream) {
        if (chunk.length) throw new Error('Expected an empty download')
      }
    }
    // A buffer has a definite end even when a deferred upload needs one
    // last empty PATCH. It needs no content fingerprint.
    const source = emptyFile ? Buffer.alloc(0) : stream
    // chunkSize needs to be a finite value if the stream is not a file stream (fs.createReadStream)
    // https://github.com/tus/tus-js-client/blob/4479b78032937ac14da9b0542e489ac6fe7e0bc7/lib/node/fileReader.js#L50
    const chunkSize = this.options.chunkSize || (isFileStream ? Infinity : 50e6)

    type TusUploadOptions = ConstructorParameters<typeof tus.Upload>[1]

    const tusRet = await new Promise<UploadResult>((resolve, reject) => {
      // Keep the checked request URL for resume. The client can retain a
      // different spelling of the same Location, including literal spaces.
      let url: string | null = null
      const tusOptions: TusUploadOptions = {
        httpStack: tusHttpStack,
        ...(emptyFile && { fingerprint: async () => '' }),
        ...(this.options.endpoint != null && {
          endpoint: this.options.endpoint,
        }),
        ...(this.options.uploadUrl != null && {
          uploadUrl: this.options.uploadUrl,
        }),
        retryDelays: [0, 1000, 3000, 5000],
        chunkSize,
        headers: headerSanitize(this.options.headers),
        addRequestId: true,
        onBeforeRequest: (req: {
          getURL: () => string
          getMethod: () => string
        }) => {
          // A deferred HEAD only affects the preparation of its next PATCH.
          if (emptyFile && this.tus)
            this.tus.options.uploadLengthDeferred = false
          if (req.getMethod() !== 'DELETE') this.#tusStartPending = false
          // abort() only stops the request in flight: a start() still waiting
          // on its first request clears tus-js-client's aborted flag and goes
          // on, creating uploads after a cancel's DELETE and reading a temp
          // file we deleted. Refuse every request but that DELETE once the
          // upload is paused or over; aborting first keeps tus quiet about it.
          if (
            this.#uploadState !== states.uploading &&
            req.getMethod() !== 'DELETE'
          ) {
            this.#tusStarted = false
            this.tus?.abort().catch(() => {})
            throw new RefusedRequestError('Upload is not running')
          }
          url = parseTusDestination(req.getURL()).href
          this.#assertAllowedDestination(url)
          this.#requestPending = true
          this.#activityAt = Date.now()
        },
        // Check where the server sends the upload as soon as it says, before
        // tus reads any of the file for it: refused in onBeforeRequest, that
        // read would be left to fail on a temp file we have deleted.
        onAfterResponse: (req, res) => {
          this.#requestPending = false
          this.#activityAt = Date.now()
          const method = req.getMethod()
          const status = res.getStatus()
          if (status < 200 || status >= 300) return
          if (
            (method === 'HEAD' || (emptyFile && method === 'PATCH')) &&
            (isFileStream || emptyFile) &&
            this.size != null
          ) {
            const offset = Number(res.getHeader('Upload-Offset'))
            // Upload-Length is absent while an upload defers its length.
            const length = res.getHeader('Upload-Length')
            if (
              !Number.isSafeInteger(offset) ||
              offset < 0 ||
              offset > this.size ||
              (length != null && Number(length) !== this.size)
            ) {
              const error = new RefusedRequestError(
                'Tus resume offset or length does not match the source file',
              )
              this.tus?.abort().catch(() => {})
              this.#rejectUpload?.(error)
              throw error
            }
            if (emptyFile && method === 'HEAD' && this.tus) {
              this.tus.options.uploadLengthDeferred =
                length == null && res.getHeader('Upload-Defer-Length') === '1'
            }
          }
          // tus-js-client follows the Location of any 2xx creation response.
          if (method !== 'POST') return
          try {
            const location = res.getHeader('Location')
            if (!location?.trim())
              throw new RefusedRequestError('Missing tus creation location')
            const createdUrl = parseTusDestination(location, req.getURL()).href
            this.#assertAllowedDestination(createdUrl)
            this.#createdTusUrl = createdUrl
            url = createdUrl
          } catch (err) {
            this.tus?.abort().catch(() => {})
            this.#rejectUpload?.(toError(err))
          }
        },
        // tus-js-client retries any request that failed without a response,
        // which includes the ones refused above.
        onShouldRetry: (err, retryAttempt, options) =>
          !(err.causingError instanceof RefusedRequestError) &&
          (tus.defaultOptions?.onShouldRetry?.(err, retryAttempt, options) ??
            true),
        metadata: {
          // file name and type as required by the tusd tus server
          // https://github.com/tus/tusd/blob/5b376141903c1fd64480c06dde3dfe61d191e53d/unrouted_handler.go#L614-L646
          filename: this.uploadFileName,
          ...(this.metadata.type != null && {
            filetype: this.metadata.type,
          }),
          ...Object.fromEntries(
            Object.entries(this.metadata).map(([k, v]) => [k, String(v)]),
          ),
        },
        onError(error) {
          logger.error(error, 'uploader.tus.error')
          // deleting tus originalRequest field because it uses the same http-agent
          // as companion, and this agent may contain sensitive request details (e.g headers)
          // previously made to providers. Deleting the field would prevent it from getting leaked
          // to the frontend etc.
          Reflect.deleteProperty(error, 'originalRequest')
          Reflect.deleteProperty(error, 'originalResponse')
          reject(error)
        },
        onProgress(bytesUploaded, bytesTotal) {
          uploader.onProgress(bytesUploaded, bytesTotal)
        },
        onSuccess({ lastResponse }) {
          // Pass on the destination's answer, as multipart does, but only a
          // JSON one: clients JSON.parse responseText and would fail the upload
          // on anything else. tus servers usually answer without a body.
          const responseText = lastResponse.getBody()
          if (!isJson(responseText)) {
            resolve({ url })
            return
          }
          resolve({
            url,
            extraData: {
              response: { status: lastResponse.getStatus(), responseText },
            },
          })
        },
      }

      if (deferred && !emptyFile) {
        tusOptions.uploadLengthDeferred = true
      } else {
        if (this.size == null) {
          reject(
            new Error(
              'tusDeferredUploadLength needs to be enabled if no file size is provided by the provider',
            ),
          )
          return
        }
        tusOptions.uploadLengthDeferred = false
        tusOptions.uploadSize = this.size
      }

      this.tus = new tus.Upload(source, tusOptions)

      this.#scheduleTusControl()
    })

    if (this.tus != null && this.size != null) {
      const tusSize: unknown = Reflect.get(this.tus, '_size')
      if (typeof tusSize === 'number' && tusSize !== this.size) {
        logger.warn(
          `Tus uploaded size ${tusSize} different from reported URL size ${this.size}`,
          'upload.tus.mismatch.error',
        )
      }
    }

    return tusRet
  }

  async #uploadMultipart(stream: NodeReadableStream): Promise<UploadResult> {
    if (!this.options.endpoint) {
      throw new Error('No multipart endpoint set')
    }

    function getRespObj(response: Response<string>): UploadExtraDataResponse {
      // remove browser forbidden headers
      const {
        'set-cookie': deleted,
        'set-cookie2': deleted2,
        ...headers
      } = response.headers

      return {
        responseText: response.body,
        status: response.statusCode,
        statusText: response.statusMessage,
        headers,
      }
    }

    // FormData reads lazily. A progress listener must not drain a buffered
    // file while the encoder is still writing the form headers.
    if (this.options.useFormData) stream.pause()
    let bytesUploaded = 0
    stream.on('data', (data) => {
      bytesUploaded += data.length
      this.onProgress(bytesUploaded, undefined)
    })

    const url = this.options.endpoint
    let framingError: Error | undefined
    const controller = new AbortController()
    this.#abortRequest = () => controller.abort()
    const reqOptions: OptionsOfTextResponseBody = {
      signal: controller.signal,
      headers: headerSanitize(this.options.headers),
      responseType: 'text',
      // The body is a one-shot stream (or FormData wrapping one). got retries
      // PUT on network errors by default; the retry fired after this promise
      // had settled and threw outside any handler, taking the process down.
      retry: { limit: 0 },
      hooks: {
        beforeRedirect: [
          (options) => {
            const { url } = options
            if (url != null) {
              this.#assertAllowedDestination(
                typeof url === 'string' ? url : url.href,
              )
            }
          },
        ],
      },
    }

    if (this.options.useFormData) {
      const formData = new FormData()

      for (const [key, value] of Object.entries(this.metadata)) {
        formData.append(key, value)
      }

      // see https://github.com/octet-stream/form-data/blob/73a5a24e635938026538673f94cbae1249a3f5cc/readme.md?plain=1#L232
      formData.set(this.fieldname, {
        type: this.metadata.type || 'application/octet-stream',
        name: this.uploadFileName,
        [Symbol.toStringTag]: 'File',
        stream() {
          return stream
        },
      })

      // Stay on form-data-encoder 2: version 4 splits byte arrays over 64 KiB
      // by slicing the backing ArrayBuffer without the view's byteOffset, which
      // sends the wrong bytes for a Buffer that is a view into a larger one.
      // @ts-expect-error Version 2 types entries() as a Generator; formdata-node returns an IterableIterator.
      const encoder = new FormDataEncoder(formData)
      reqOptions.headers = { ...reqOptions.headers, ...encoder.headers }
      reqOptions.body = Readable.from(encoder)
    } else {
      if (this.size != null) {
        reqOptions.headers = {
          ...reqOptions.headers,
          'content-length': `${this.size}`,
        }
      }
      reqOptions.body =
        this.size != null
          ? limitToAnnouncedSize(stream, this.size, (err) => {
              framingError = err
            })
          : stream
    }

    try {
      const httpMethod =
        (this.options.httpMethod ?? '').toUpperCase() === 'PUT' ? 'put' : 'post'
      this.#requestPending = true
      const response = await got[httpMethod](url, reqOptions).finally(() => {
        this.#requestPending = false
        this.#activityAt = Date.now()
      })

      if (this.size != null && bytesUploaded !== this.size) {
        const errMsg = `uploaded only ${bytesUploaded} of ${this.size} with status: ${response.statusCode}`
        logger.error(errMsg, 'upload.multipart.mismatch.error')
        throw new Error(errMsg)
      }

      let bodyURL = null
      try {
        bodyURL = JSON.parse(response.body)?.url
      } catch {
        // response.body can be undefined or an empty string
        // in that case we ignore and continue.
      }

      return {
        url: bodyURL,
        extraData: { response: getRespObj(response), bytesUploaded },
      }
    } catch (err) {
      // A body that did not match the announced size is our own error; surface
      // it rather than got's generic request failure.
      if (framingError) throw framingError
      const errObj = isRecord(err) ? err : null
      const response =
        errObj && isRecord(errObj['response']) ? errObj['response'] : null
      const statusCode =
        response && typeof response['statusCode'] === 'number'
          ? response['statusCode']
          : undefined
      // Got's HTTPError message names the full URL, so a presigned query
      // (signature included) would end up in the log. Our own abort isn't
      // logged: the upload has already failed with the reason.
      if (!controller.signal.aborted) {
        logger.error(
          statusCode != null
            ? `Upload destination answered with status ${statusCode}`
            : err,
          'upload.multipart.error',
        )
      }

      if (statusCode != null) {
        const statusMessage =
          typeof errObj?.['statusMessage'] === 'string'
            ? errObj['statusMessage']
            : 'Request failed'
        throw Object.assign(new Error(statusMessage), {
          extraData: getRespObj(response as unknown as Response<string>),
        })
      }

      throw new Error('Unknown multipart upload error', { cause: err })
    }
  }

  /**
   * Upload the file to S3 using a Multipart upload.
   */
  async #uploadS3Multipart(
    stream: NodeReadableStream,
    req: Request,
  ): Promise<UploadResult> {
    if (!this.options.s3) {
      throw new Error(
        'The S3 client is not configured on this companion instance.',
      )
    }

    const filename = this.uploadFileName
    const s3Options = this.options.s3
    const { metadata } = this
    const { client, options } = s3Options

    const params: PutObjectCommandInput = {
      Bucket: getBucket({
        bucketOrFn: options.bucket,
        req,
        metadata,
        filename,
      }),
      Key: options.getKey({ req, filename, metadata }),
      ContentType: metadata.type,
      Metadata: rfc2047EncodeMetadata(metadata),
      Body: stream,
      ...s3WriteParams(options),
    }

    const upload = new Upload({
      client,
      params,
      // using chunkSize as partSize too, see https://github.com/transloadit/uppy/pull/3511
      ...(this.options.chunkSize != null && {
        partSize: this.options.chunkSize,
      }),
      queueSize: S3_QUEUE_SIZE,
      leavePartsOnError: true, // https://github.com/aws/aws-sdk-js-v3/issues/2311
    })
    // Stops further parts and the completion of a multipart upload. lib-storage
    // can't stop a request already sent, so a file that fits in one part (a
    // single PutObject) may still be stored.
    this.#abortRequest = () => {
      upload.abort().catch(() => {})
    }
    // the part size lib-storage uses when none is given
    const partSize =
      this.options.chunkSize ??
      Math.max(S3_MIN_PART_SIZE, Math.ceil((this.size ?? 0) / S3_MAX_PARTS))
    this.#requestPendingLimitMs = Math.max(
      PAUSED_TIMEOUT_MS,
      ((S3_QUEUE_SIZE * partSize) / MIN_S3_BYTES_PER_SECOND) * 1000,
    )

    upload.on('httpUploadProgress', ({ loaded, total }) => {
      this.onProgress(loaded, total)
    })

    this.#requestPending = true
    const data = await upload.done().finally(() => {
      this.#requestPending = false
      this.#activityAt = Date.now()
    })
    return {
      url: data?.Location || null,
      extraData: {
        response: {
          status: data.$metadata.httpStatusCode,

          responseText: JSON.stringify(data),
          headers: {
            'content-type': 'application/json',
          },
        },
      },
    }
  }
}
