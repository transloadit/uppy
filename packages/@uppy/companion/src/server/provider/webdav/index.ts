import type { Readable } from 'node:stream'

import type { RequestInfo, RequestInit } from 'node-fetch'
import type { Promisable } from 'type-fest'
import type { WebDAVClientOptions } from 'webdav'

import type {
  ProviderDownloadOptions,
  ProviderDownloadResponse,
  ProviderListOptions,
  ProviderListResponse,
  ProviderLogoutResponse,
  ProviderSimpleAuthOptions,
} from '../Provider.js'

import { finished, pipeline, Transform } from 'node:stream'
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  createInflateRaw,
} from 'node:zlib'

import fetch, { Headers, Response } from 'node-fetch'
import { AuthType, createClient, getPatcher } from 'webdav'

import {
  getProtectedHttpAgent,
  openProtectedStream,
  requestWithEmptyQuery,
  validateURL,
} from '../../helpers/request.js'
import { isRecord } from '../../helpers/type-guards.js'
import logger from '../../logger.js'
import {
  ProviderApiError,
  ProviderAuthError,
  ProviderUserError,
} from '../error.js'
import { userError } from '../errorCodes.js'
import Provider from '../Provider.js'
import { validateResponseXml } from './validateResponseXml.js'

const defaultDirectory = '/'
const downloadEncodings = ['gzip', 'x-gzip', 'deflate', 'x-deflate', 'br']

/**
 * Upper bound on a WebDAV response that Companion buffers in memory
 * (PROPFIND listings and stat calls). The `webdav` package reads those with
 * `response.text()` after decompression and parses them synchronously, so an
 * anonymous caller pointing simple-auth at a hostile server could inflate a
 * small gzip body into hundreds of megabytes and abort the process.
 * node-fetch enforces `size` only when a body is consumed whole, so file
 * downloads (which stream `response.body`) are not limited by this.
 *
 * The webdav patcher is a package-wide singleton, so this applies to every
 * webdav client in the process. An embedder that replaces this fetch patch
 * must preserve the same bounds.
 */
export const MAX_WEBDAV_RESPONSE_BYTES = 5 * 1024 * 1024

// A slow consumer (for example tus waiting for a full chunk) retains
// whole blocks even when each HTTP chunk is just one byte.
function byteBatcher(onRead?: () => void): Transform {
  const blockSize = 8192
  let block = Buffer.allocUnsafe(blockSize)
  let used = 0
  let timer: NodeJS.Timeout | undefined
  const flushBlock = Buffer.alloc(0)
  function flushPartial() {
    if (used) batches.push(Buffer.from(block.subarray(0, used)))
    used = 0
  }
  const batches = new Transform({
    readableHighWaterMark: blockSize,
    writableHighWaterMark: 1024,
    read(size) {
      const start = onRead
      onRead = undefined
      start?.()
      Transform.prototype._read.call(this, size)
    },
    transform(chunk: Buffer, _encoding, done) {
      if (chunk === flushBlock) {
        flushPartial()
        done()
        return
      }
      if (chunk.length >= blockSize) {
        flushPartial()
        done(null, chunk)
        return
      }
      const copied = chunk.copy(block, used)
      used += copied
      if (used === blockSize) {
        this.push(block)
        block = Buffer.allocUnsafe(blockSize)
        used = chunk.copy(block, 0, copied)
      }
      // A slow source must still show progress to the upload stall watcher.
      if (used && !timer) {
        timer = setTimeout(() => {
          timer = undefined
          // Queue the flush as a write. Transform then waits for a read
          // before accepting more data when this fills the output queue.
          if (used && batches.writable) batches.write(flushBlock)
        }, 1000).unref()
      }
      done()
    },
    flush(done) {
      clearTimeout(timer)
      flushPartial()
      done()
    },
    destroy(error, done) {
      clearTimeout(timer)
      done(error)
    },
  })
  return batches
}

// pipeline forwards errors to the returned stream and closes the source on
// cancellation. Group small buffers on both sides of any decompressor.
function batchBytes(
  source: Readable,
  coding?: string,
  emptyFile = false,
): Readable {
  if (!coding || !downloadEncodings.includes(coding)) {
    return pipeline(source, byteBatcher(), () => {})
  }

  // The response can fail between receiving its headers and this handoff.
  if (source.errored || source.destroyed) {
    throw source.errored ?? new Error('WebDAV download closed before reading')
  }

  // Some servers label an empty file gzip or deflate but send no frame.
  // Wait for clean EOF and require an explicit zero length in the listing.
  const allowEmpty = emptyFile && coding !== 'br'

  // Wait for the upload to read before allocating a decoder. Servers send
  // deflate with or without a zlib header, so peek at the first byte.
  const output = byteBatcher(() => {
    source.once('readable', () => {
      if (output.destroyed) return
      const first = source.read(1) as Buffer | null
      if (!first && allowEmpty) return // finished() verifies EOF below
      if (first) source.unshift(first)
      const decoder =
        coding === 'br'
          ? createBrotliDecompress()
          : coding.endsWith('gzip')
            ? createGunzip()
            : first && (first[0]! & 0x0f) !== 8
              ? createInflateRaw()
              : createInflate()
      stopWaiting()
      pipeline(source, byteBatcher(), decoder, output, () => {})
    })
  })
  // Until pipeline takes over, watch for both errors and premature closes.
  const stopWaiting = finished(source, { writable: false }, (error) => {
    if (!error && allowEmpty) output.end()
    else output.destroy(error ?? new Error('Empty encoded WebDAV response'))
  })
  // The consumer may still be awaiting the download when the source fails.
  output.on('error', () => {})
  output.once('close', () => {
    stopWaiting()
    source.destroy()
  })
  return output
}

// The fetch hook is shared with every user of this SDK. The SDK forwards
// our deadline signal unchanged, so only discard failed listings we own.
const listingSignals = new WeakSet<NonNullable<RequestInit['signal']>>()
function listingDeadline(timeout: number): AbortSignal {
  const signal = AbortSignal.timeout(timeout)
  listingSignals.add(signal)
  return signal
}

getPatcher().patch('fetch', async (url: unknown, options: unknown) => {
  // webdav's hot-patcher has no typed fetch boundary.
  const requestOptions = options as RequestInit
  const headers = new Headers(requestOptions.headers)
  const listing = requestOptions.method?.toUpperCase() === 'PROPFIND'
  const ownListing =
    listing &&
    requestOptions.signal &&
    listingSignals.has(requestOptions.signal)
  // Decode our listings after grouping the incoming chunks. Leave other
  // clients' decoding and login challenges to node-fetch and the SDK.
  headers.set('accept-encoding', 'identity')
  const response = await fetch(url as RequestInfo, {
    ...requestOptions,
    ...(ownListing && { compress: false }),
    headers,
    size: MAX_WEBDAV_RESPONSE_BYTES,
  })
  if (listing) {
    // The SDK treats any status below 400 as a listing, even a redirect
    // without a destination. Only pass on a validated success body.
    if (!response.ok) {
      if (!ownListing) return response
      ;(response.body as Readable | null)?.destroy()
      throw Object.assign(new Error('WebDAV PROPFIND failed'), {
        status: response.status,
        statusCode: response.status,
        response,
      })
    }
    // response.text() keeps every chunk until the listing is complete.
    const bodyOptions = {
      size: MAX_WEBDAV_RESPONSE_BYTES,
      headers: response.headers,
    }
    const coding = ownListing
      ? response.headers.get('content-encoding')?.toLowerCase()
      : undefined
    const xml = await new Response(
      response.body && batchBytes(response.body as Readable, coding),
      bodyOptions,
    ).text()
    validateResponseXml(xml)
    return new Response(xml, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
  return response
})

// A parsed URL can't contain whitespace, and node-fetch puts a space after it.
// Don't stop at quotes: `'` stays unencoded in userinfo and paths.
// Only http(s): WebDAV URLs are validated to those schemes, and a literal
// prefix keeps the match linear on long messages.
const urlInText = /https?:\/\/\S+/gi

/**
 * node-fetch's transport errors (connection refused, DNS, TLS) and
 * its refusal of a URL with `user:pass@` quote the full request URL in their
 * message, and a WebDAV URL can be the credential. Keep only each URL's
 * origin, without userinfo, plus the error's name, code and stack frames.
 * HTTP status errors pass unchanged, so mapProviderError() still sees their
 * `status` and `response`: their message never quotes the request URL, only
 * the server's status text.
 */
function redactUrls(err: unknown): unknown {
  if (
    !(err instanceof Error) ||
    err['response' as keyof Error] != null ||
    err['status' as keyof Error] != null
  )
    return err
  const message = err.message.replace(urlInText, (url) => {
    try {
      return `${new URL(url).origin}/[redacted]`
    } catch {
      return '[redacted URL]'
    }
  })
  if (message === err.message) return err
  const redacted = Object.assign(new Error(message), {
    name: err.name,
    ...(isRecord(err) &&
      typeof err['code'] === 'string' && { code: err['code'] }),
  })
  const frames = (err.stack ?? '')
    .split('\n')
    .filter((line) => line.startsWith('    at '))
  redacted.stack = [`${redacted.name}: ${message}`, ...frames].join('\n')
  return redacted
}

/**
 * `ocis`: the share link is from ownCloud Infinite Scale, which serves public
 * links at `/dav/public-files/<token>` rather than `/public.php/webdav/`.
 * Found out once in simpleAuth() and kept in the session.
 */
type WebdavUserSession = { webdavUrl?: string; ocis?: boolean }
type WebdavClient = ReturnType<typeof createClient> & {
  getDownloadUrl: (path: string) => string
}

const isPublicLink = (webdavUrl: string) => /\/s\/([^/]+)/.test(webdavUrl)

type WebdavListItem = {
  isFolder: boolean
  icon: string
  id: string
  name: string
  modifiedDate?: string
  requestPath: string
  mimeType?: string
  size?: number
  thumbnail?: null
}

/**
 * Adapter for WebDAV servers that support simple auth (non-OAuth).
 */
export default class WebdavProvider extends Provider<WebdavUserSession> {
  requestTimeoutMs = 30_000
  static override get hasSimpleAuth() {
    return true
  }

  isAuthenticated({
    providerUserSession,
  }: {
    providerUserSession: WebdavUserSession
  }): boolean {
    return providerUserSession.webdavUrl != null
  }

  getClient({
    providerUserSession,
  }: {
    providerUserSession: WebdavUserSession
  }): WebdavClient {
    const webdavUrl = providerUserSession?.webdavUrl
    const { allowLocalUrls } = this
    if (
      webdavUrl == null ||
      webdavUrl.length === 0 ||
      !validateURL(webdavUrl, allowLocalUrls)
    ) {
      throw new Error('invalid public link url')
    }

    // Is this an ownCloud, Nextcloud or oCIS public link URL? e.g. https://example.com/s/kFy9Lek5sm928xP
    if (isPublicLink(webdavUrl)) {
      const [baseURL, publicLinkToken] = webdavUrl.split('/s/')
      if (!baseURL || !publicLinkToken) {
        throw new Error('invalid public link url')
      }
      const base = baseURL.replace('/index.php', '')

      return this.getClientHelper({
        url: providerUserSession.ocis
          ? `${base}/dav/public-files/${encodeURIComponent(publicLinkToken)}`
          : `${base}/public.php/webdav/`,
        authType: AuthType.Password,
        username: publicLinkToken,
        password: 'null',
      })
    }

    // normal public WebDAV urls
    return this.getClientHelper({
      url: webdavUrl,
      authType: AuthType.None,
    })
  }

  override logout(): ProviderLogoutResponse {
    return { revoked: true }
  }

  override async simpleAuth({
    requestBody,
  }: ProviderSimpleAuthOptions): Promise<WebdavUserSession> {
    if (!isRecord(requestBody) || !isRecord(requestBody['form'])) {
      throw new ProviderUserError({ message: 'Invalid request body' })
    }
    const webdavUrl = requestBody['form']['webdavUrl']
    // Building the client parses and checks the URL without a request, so
    // what it rejects is the user's input, not a failure of the server.
    try {
      if (typeof webdavUrl !== 'string' || webdavUrl.length === 0) {
        throw new Error('no URL')
      }
      await this.getClient({ providerUserSession: { webdavUrl } })
    } catch {
      throw userError('WEBDAV_INVALID_URL', 'Enter a valid WebDAV URL')
    }

    try {
      // One deadline for every attempt, so a fallback can't extend it.
      const signal = listingDeadline(this.requestTimeoutMs)
      // call the list operation as a way to validate the url
      const tryListing = async (providerUserSession: WebdavUserSession) => {
        const client = await this.getClient({ providerUserSession })
        await client.getDirectoryContents(defaultDirectory, { signal })
        return providerUserSession
      }

      try {
        return await tryListing({ webdavUrl })
      } catch (err) {
        // A share link that isn't Nextcloud/ownCloud 10 may be oCIS. If that
        // fails too, report the first error.
        if (!isPublicLink(webdavUrl)) throw err
        return await tryListing({ webdavUrl, ocis: true }).catch(() => {
          throw err
        })
      }
    } catch (err) {
      // The raw error's `response.url` is the WebDAV URL, which for a share
      // link is itself the credential, and transport errors quote the URL in
      // their message. Log and throw the mapped, redacted error instead.
      const mapped = this.mapProviderError(redactUrls(err))
      logger.error(mapped, 'provider.webdav.error')
      const code = isRecord(err) ? err['code'] : undefined
      if (
        typeof code === 'string' &&
        ['ECONNREFUSED', 'ENOTFOUND'].includes(code)
      ) {
        throw userError('WEBDAV_CANNOT_CONNECT', 'Cannot connect to server')
      }
      // No session exists yet, so a 401 here means wrong credentials, not an
      // expired login: answered as an auth error, Uppy would silently show
      // the login form again.
      if (isRecord(err) && err['status'] === 401) {
        throw userError(
          'WEBDAV_LOGIN_FAILED',
          'The WebDAV server rejected the login. Check the URL and password',
        )
      }
      throw mapped
    }
  }

  /**
   * Redact WebDAV URLs from errors before the base class logs and maps them:
   * the URL may carry the credential (a token in the path or query, or
   * `user:pass@`).
   */
  protected override withErrorHandling<T>(
    tag: string,
    fn: () => Promisable<T>,
  ): Promise<T> {
    return super.withErrorHandling(tag, async () => {
      try {
        return await fn()
      } catch (err) {
        throw redactUrls(err)
      }
    })
  }

  getClientHelper({
    url,
    ...options
  }: { url: string } & WebDAVClientOptions): WebdavClient {
    const { allowLocalUrls } = this
    if (!validateURL(url, allowLocalUrls)) {
      throw new Error('invalid webdav url')
    }
    if (
      decodeURIComponent(new URL(url).pathname).split('/').filter(Boolean)
        .length > 32
    ) {
      throw new Error('WebDAV URL exceeds the maximum folder depth')
    }
    const HttpAgent = getProtectedHttpAgent({
      protocol: 'http',
      allowLocalIPs: allowLocalUrls,
    })
    const HttpsAgent = getProtectedHttpAgent({
      protocol: 'https',
      allowLocalIPs: allowLocalUrls,
    })

    const client = createClient(url, {
      ...options,
      httpAgent: new HttpAgent(),
      httpsAgent: new HttpsAgent(),
    })
    // Use the SDK's path encoding without putting share credentials in the
    // URL. The authenticated client supplies those in the request headers.
    return Object.assign(client, {
      getDownloadUrl: (path: string) =>
        createClient(url).getFileDownloadLink(path),
    })
  }

  override list({
    providerUserSession,
    query,
  }: ProviderListOptions<WebdavUserSession>): Promise<ProviderListResponse> {
    return this.withErrorHandling('provider.webdav.list.error', async () => {
      if (!this.isAuthenticated({ providerUserSession })) {
        throw new ProviderAuthError()
      }

      const data: { items: WebdavListItem[] } = { items: [] }
      const client = await this.getClient({ providerUserSession })

      const dir = await client.getDirectoryContents(
        (typeof query?.['directory'] === 'string'
          ? query?.['directory']
          : undefined) || '/',
        { signal: listingDeadline(this.requestTimeoutMs) },
      )

      for (const item of dir) {
        const isFolder = item.type === 'directory'
        // The server's own path for the item. Prefixing the client-supplied
        // route id instead let one request allocate (id length × item count)
        // bytes of strings, enough to exhaust the heap.
        const requestPath = encodeURIComponent(item.filename)

        let modifiedDate: string | undefined
        try {
          modifiedDate = new Date(item.lastmod).toISOString()
        } catch (_e) {
          // ignore invalid date from server
        }

        // Determine icon based on type and MIME type
        let icon = 'file'
        if (isFolder) {
          icon = 'folder'
        } else if (item.mime?.startsWith('video/')) {
          icon = 'video'
        }

        const listItem: WebdavListItem = {
          isFolder,
          icon,
          id: requestPath,
          name: item.basename,
          requestPath,
          ...(modifiedDate && { modifiedDate }),
          ...(!isFolder && {
            ...(item.mime != null && { mimeType: item.mime }),
            ...(item.size != null && { size: item.size }),
            thumbnail: null,
          }),
        }
        data.items.push(listItem)
      }

      return data
    })
  }

  override download({
    id,
    providerUserSession,
  }: ProviderDownloadOptions<WebdavUserSession>): Promise<ProviderDownloadResponse> {
    return this.withErrorHandling(
      'provider.webdav.download.error',
      async () => {
        const client = await this.getClient({ providerUserSession })
        const statResult = await client.stat(id, {
          details: true,
          signal: listingDeadline(this.requestTimeoutMs),
        })
        const stat = 'data' in statResult ? statResult.data : statResult
        // The SDK defaults a missing length to zero. A bodyless reply is
        // sufficient only when the listing explicitly describes an empty file.
        const emptyFile =
          stat.type === 'file' &&
          stat.size === 0 &&
          /^0+$/.test(String(stat.props?.getcontentlength).trim())
        // Read directly from the protected HTTP stream. node-fetch inserts a
        // PassThrough with its own queues even while the upload is idle.
        const ac = new AbortController()
        const timer = setTimeout(() => ac.abort(), this.requestTimeoutMs)
        try {
          const { stream, response } = await openProtectedStream(
            client.getDownloadUrl(`/${id}`),
            this.allowLocalUrls,
            {
              headers: client.getHeaders(),
              request: requestWithEmptyQuery,
              signal: ac.signal,
              retry: { limit: 0 },
            },
            {
              supportedEncodings: downloadEncodings,
              allowEncodedNoContent: emptyFile,
              // Signed downloads can exceed the usual browser URL limit.
              maxRedirectLength: 16 * 1024,
            },
          )
          if (response.statusCode >= 300) {
            stream.destroy()
            throw Object.assign(new Error('WebDAV GET failed'), {
              status: response.statusCode,
              statusCode: response.statusCode,
              response,
            })
          }
          // A 204 describes the representation without sending an encoded
          // body. It can only supply the contents of a zero-length file.
          if (response.statusCode === 204) {
            if (!emptyFile) {
              stream.destroy()
              throw new Error(
                'WebDAV returned no content without a confirmed empty file',
              )
            }
            return { stream: batchBytes(stream), size: stat.size, emptyFile }
          }
          // Some servers ignore Accept-Encoding: identity. Decode one
          // supported coding only after accepting the final response.
          const coding = response.headers['content-encoding']?.toLowerCase()
          return {
            stream: batchBytes(
              stream,
              coding,
              response.statusCode === 200 && emptyFile,
            ),
            size: stat.size,
            emptyFile,
          }
        } finally {
          // The deadline applies to the headers, not to the file transfer.
          clearTimeout(timer)
        }
      },
    )
  }

  protected override mapProviderError(err: unknown): unknown {
    const status = isRecord(err) ? err['status'] : undefined
    if (status === 401) return new ProviderAuthError()
    const response = isRecord(err) ? err['response'] : undefined
    if (response != null) {
      return new ProviderApiError(
        'WebDAV API error',
        typeof status === 'number' ? status : undefined,
      )
    }
    return err
  }
}
