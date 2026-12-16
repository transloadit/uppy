import type { Duplex } from 'node:stream'

import type { ObjectCannedACL, ServerSideEncryption } from '@aws-sdk/client-s3'

import type {
  GetBucketFn,
  S3ObjectWriteOptions,
} from '../../schemas/companion.js'
import type { Request } from '../../types/express.js'

import crypto from 'node:crypto'
import querystring from 'node:querystring'

const authTagLength = 16
const nonceLength = 16
const encryptionKeyLength = 32
const ivLength = 12

// URL.search cannot distinguish a bare question mark from no query.
export function hasEmptyQuery(url: URL): boolean {
  return !url.search && url.href.split('#', 1)[0]?.endsWith('?') === true
}

/**
 * Checks whether a URL matches a single `uploadUrls` allowlist entry.
 *
 * `RegExp` entries are tested as written. Strings are compared literally: same
 * origin, and the path must match at a path boundary, so an allowed endpoint
 * still admits the resumable upload id appended to it.
 *
 * Strings were once compiled into regexes, which made them unanchored: any URL
 * merely *containing* an allowed one passed, so a caller could point Companion
 * at an internal host. https://github.com/transloadit/uppy/issues/6480
 */
const matchesUploadUrl = (
  value: string,
  criterion: string | RegExp,
): boolean => {
  if (criterion instanceof RegExp) return criterion.test(value)
  if (value === criterion) return true

  let url: URL
  let allowed: URL
  try {
    url = new URL(value)
    allowed = new URL(criterion)
  } catch {
    // A non-absolute entry can only ever match exactly, checked above.
    return false
  }

  // `origin` is "null" for non-special schemes, which would compare equal.
  if (url.origin === 'null' || url.origin !== allowed.origin) return false

  // An entry without a path (`https://example.com`) allows its whole origin.
  const allowedPath = allowed.pathname
  if (allowedPath === '/') return true

  if (url.pathname === allowedPath) return true
  return url.pathname.startsWith(
    allowedPath.endsWith('/') ? allowedPath : `${allowedPath}/`,
  )
}

/** Checks a URL against the `uploadUrls` allowlist. */
export const hasUploadUrlMatch = (
  value: string,
  criteria: ReadonlyArray<string | RegExp>,
): boolean => criteria.some((i) => matchesUploadUrl(value, i))

/**
 * Checks a hostname against the `server.validHosts` allowlist.
 *
 * `RegExp` entries are tested as written, strings compared literally. Whether
 * a string was a pattern used to be inferred from its characters, which could
 * not tell `[dp]ev.example.com` from a hostname, and read `.` as a literal dot
 * in one entry and as "any character" in the next.
 */
export const hasHostMatch = (
  value: string,
  criteria: ReadonlyArray<string | RegExp>,
): boolean =>
  criteria.some((i) =>
    i instanceof RegExp
      ? i.test(value)
      : value.toLowerCase() === i.toLowerCase(),
  )

export const jsonStringify = (data: unknown): string => {
  const cache: unknown[] = []
  return JSON.stringify(data, (_key, value) => {
    if (typeof value === 'object' && value !== null) {
      if (cache.indexOf(value) !== -1) {
        // Circular reference found, discard key
        return undefined
      }
      cache.push(value)
    }
    return value
  })
}

// all paths are assumed to be '/' prepended

/**
 * Returns a URL builder.
 *
 * The returned function builds Companion-targeted URLs, optionally including the
 * server protocol/host for external use.
 */
export function getURLBuilder(options: {
  server?: {
    protocol?: string | undefined
    host?: string | undefined
    path?: string | undefined
    implicitPath?: string | undefined
  }
}) {
  return (
    subPath: string,
    isExternal: boolean,
    excludeHost?: boolean,
  ): string => {
    const server = options.server ?? {}
    let path = ''

    if (isExternal && server.implicitPath) path += server.implicitPath
    if (server.path) path += server.path
    path += subPath

    if (excludeHost) return path

    return `${server.protocol}://${server.host}${path}`
  }
}

export const getRedirectPath = (providerName: string): string =>
  `/${providerName}/redirect`

/**
 * Create an AES-CCM encryption key and initialization vector from the provided
 * secret and a random nonce.
 */
function createSecrets(
  secret: string | Buffer,
  nonce: Buffer | undefined,
): { key: Buffer; iv: Buffer } {
  const key = crypto.hkdfSync(
    'sha256',
    secret,
    new Uint8Array(32),
    nonce ?? new Uint8Array(0),
    encryptionKeyLength + ivLength,
  )
  const buf = Buffer.from(key)
  return {
    key: buf.subarray(0, encryptionKeyLength),
    iv: buf.subarray(encryptionKeyLength, encryptionKeyLength + ivLength),
  }
}

/**
 * Encrypt a string with AES-256-CCM and a random nonce.
 * Ciphertext as a hex string, prefixed with 32 hex characters containing the iv.
 *
 * The returned ciphertext is prefixed with the nonce (hex), followed by the
 * encrypted data (base64url).
 */
export const encrypt = (input: string, secret: string | Buffer): string => {
  const nonce = crypto.randomBytes(nonceLength)
  const { key, iv } = createSecrets(secret, nonce)
  const cipher = crypto.createCipheriv('aes-256-ccm', key, iv, {
    authTagLength,
  })
  const encrypted = Buffer.concat([
    cipher.update(input, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return `${nonce.toString('hex')}${encrypted.toString('base64url')}`
}

/**
 * Decrypt a nonce-prefixed ciphertext produced by {@link encrypt}.
 * The iv should be in the first 32 hex characters.
 */
export const decrypt = (encrypted: string, secret: string | Buffer): string => {
  const nonceHexLength = nonceLength * 2 // because hex encoding uses 2 bytes per byte
  // NOTE: The first 32 characters are the nonce, in hex format.
  const nonce = Buffer.from(encrypted.slice(0, nonceHexLength), 'hex')
  // The rest is the encrypted string, in base64url format.
  const encryptionWithoutNonce = Buffer.from(
    encrypted.slice(nonceHexLength),
    'base64url',
  )
  // The last 16 bytes of the rest is the authentication tag
  const authTag = encryptionWithoutNonce.subarray(-authTagLength)
  // and the rest (from beginning) is the encrypted data
  const encryptionWithoutNonceAndTag = encryptionWithoutNonce.subarray(
    0,
    -authTagLength,
  )

  if (nonce.length < nonceLength) {
    throw new Error(
      'Invalid encrypted value. Maybe it was generated with an old Companion version?',
    )
  }

  const { key, iv } = createSecrets(secret, nonce)

  const decipher = crypto.createDecipheriv('aes-256-ccm', key, iv, {
    authTagLength,
  })
  decipher.setAuthTag(authTag)

  const decrypted = Buffer.concat([
    decipher.update(encryptionWithoutNonceAndTag),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}

export const defaultGetKey = ({ filename }: { filename: string }): string => {
  return `${crypto.randomUUID()}-${filename}`
}

/**
 * Our own HttpError in cases where we can't use `got`'s `HTTPError`.
 */
export class HttpError extends Error {
  statusCode: number

  responseJson: unknown

  constructor({
    statusCode,
    responseJson,
  }: { statusCode: number; responseJson: unknown }) {
    super(`Request failed with status ${statusCode}`)
    this.statusCode = statusCode
    this.responseJson = responseJson
    this.name = 'HttpError'
  }
}

type ResponseLike = { headers: Record<string, string | string[] | undefined> }
type StreamLike = NodeJS.ReadableStream & {
  pause: () => void
  destroy: (error?: Error) => unknown
  on: {
    (event: 'response', handler: (response: ResponseLike) => void): StreamLike
    (event: 'error', handler: (err: unknown) => void): StreamLike
    (
      event: 'upgrade',
      handler: (response: unknown, socket: Duplex) => void,
    ): StreamLike
  }
}

export const prepareStream = async (
  stream: StreamLike,
): Promise<{ size: number | undefined }> =>
  new Promise((resolve, reject) => {
    stream
      .on('response', (response) => {
        const contentLengthStr = response.headers['content-length']
        const contentLength =
          typeof contentLengthStr === 'string'
            ? parseInt(contentLengthStr, 10)
            : NaN
        const size =
          !Number.isNaN(contentLength) && contentLength >= 0
            ? contentLength
            : undefined
        // Don't allow any more data to flow yet.
        stream.pause()
        resolve({ size })
      })
      .on('error', (err) => {
        if (!err || typeof err !== 'object' || !('response' in err)) {
          reject(err)
          return
        }

        const response = err.response
        if (!response || typeof response !== 'object') {
          reject(err)
          return
        }

        const body = (response as { body?: unknown }).body
        const statusCode = (response as { statusCode?: unknown }).statusCode
        if (typeof body === 'string' && typeof statusCode === 'number') {
          // In this case the error object is not a normal GOT HTTPError where json is already parsed,
          // we use our own HttpError error for this scenario.
          try {
            const responseJson: unknown = JSON.parse(body)
            reject(new HttpError({ statusCode, responseJson }))
            return
          } catch {
            reject(err)
            return
          }
        }

        reject(err)
      })
      .on('upgrade', (_response, socket) => {
        socket.destroy()
        const error = new Error('Upstream protocol upgrades are not supported')
        stream.destroy(error)
        reject(error)
      })
  })

export const getBasicAuthHeader = (
  key: string | undefined,
  secret: string | undefined,
): string => {
  const base64 = Buffer.from(`${key}:${secret}`, 'binary').toString('base64')
  return `Basic ${base64}`
}

const rfc2047Encode = (dataIn: unknown): string => {
  const data = String(dataIn)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: leave it for now
  if (/^[\x00-\x7F]*$/.test(data)) return data // we return ASCII as is
  return `=?UTF-8?B?${Buffer.from(data).toString('base64')}?=` // We encode non-ASCII strings
}

export const rfc2047EncodeMetadata = (
  metadata: Record<string, unknown>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [
      rfc2047Encode(key),
      rfc2047Encode(value),
    ]),
  )

export const getBucket = ({
  bucketOrFn,
  req,
  metadata,
  filename,
}: {
  bucketOrFn: string | GetBucketFn | undefined
  req: Request
  metadata?: Record<string, unknown>
  filename?: string
}): string => {
  const bucket =
    typeof bucketOrFn === 'function'
      ? bucketOrFn({ req, metadata: metadata ?? {}, filename })
      : bucketOrFn

  if (typeof bucket !== 'string' || bucket === '') {
    // This means a misconfiguration or bug
    throw new TypeError(
      's3: bucket key must be a string or a function resolving the bucket string',
    )
  }
  return bucket
}

/**
 * The object attributes Companion asks S3 for when it writes, in the shape the
 * AWS commands take. Unset options are left out rather than sent as undefined.
 */
export function s3WriteParams({
  acl,
  awsSse,
  awsSseKmsKeyId,
}: S3ObjectWriteOptions): {
  ACL?: ObjectCannedACL
  ServerSideEncryption?: ServerSideEncryption
  SSEKMSKeyId?: string
} {
  return {
    ...(acl != null && { ACL: acl }),
    ...(awsSse != null && { ServerSideEncryption: awsSse }),
    ...(awsSseKmsKeyId != null && { SSEKMSKeyId: awsSseKmsKeyId }),
  }
}

/** A file size from a provider response (a number or numeric string), else undefined. */
export const parseSize = (value: unknown): number | undefined => {
  const size = typeof value === 'string' ? Number.parseInt(value, 10) : value
  return typeof size === 'number' && Number.isFinite(size) ? size : undefined
}

/**
 * The `nextPagePath` of a list response: `path` with the current query and the
 * provider's cursor for the next page.
 */
export const getNextPagePath = (
  path: string,
  query: object,
  cursor: string | number | undefined,
): string =>
  `${path}?${querystring.stringify({ ...query, cursor } as querystring.ParsedUrlQueryInput)}`

export const truncateFilename = (
  filename: string,
  maxFilenameLength?: number,
): string => {
  if (
    maxFilenameLength == null ||
    !Number.isFinite(maxFilenameLength) ||
    maxFilenameLength <= 0
  ) {
    // Historically, passing `undefined` resulted in no truncation (slice(0)).
    return filename
  }
  return filename.slice(maxFilenameLength * -1)
}

// Uppy and Companion both mint these with randomUUID(). Anything else must not
// reach the emitter: EventEmitter has reserved names and the Redis emitter
// subscribes with glob patterns.
export const SOCKET_TOKEN_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * An id as one URL path segment. Encoding leaves `.` and `..` as they are,
 * and URL resolution would turn them into steps up the provider's API path.
 */
export function pathSegment(id: string): string {
  if (id === '.' || id === '..') {
    throw Object.assign(new Error('Invalid id'), { name: 'ValidationError' })
  }
  return encodeURIComponent(id)
}
