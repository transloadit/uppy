import type { LookupFunction } from 'node:net'
import type { Duplex } from 'node:stream'

import type { RequestFunction, Response } from 'got'

import dns from 'node:dns'
import { Resolver } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import tls from 'node:tls'

import * as contentDisposition from 'content-disposition'
import got from 'got'
import ipaddr from 'ipaddr.js'
import validator from 'validator'

import { isCompressed } from './content-encoding.js'
import { HttpError, hasEmptyQuery } from './utils.js'

export const FORBIDDEN_IP_ADDRESS = 'Forbidden IP address'

// Example scary IPs that should return false (ipv6-to-ipv4 mapped):
// ::FFFF:127.0.0.1
// ::ffff:7f00:1
const isDisallowedIP = (ipAddress: string): boolean =>
  ipaddr.parse(ipAddress).range() !== 'unicast'

/**
 * Validates that the download URL is secure.
 *
 * @param url - The URL to validate.
 * @param allowLocalUrls - Whether to allow local addresses.
 * @param maxLength - Optional URL length limit for signed redirects.
 */
const validateURL = (
  url: string | null | undefined,
  allowLocalUrls: boolean,
  maxLength?: number,
): boolean => {
  if (!url) {
    return false
  }

  const validURLOpts = {
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: !allowLocalUrls,
    ...(maxLength != null && { max_allowed_length: maxLength }),
  }
  if (!validator.isURL(url, validURLOpts)) {
    return false
  }

  return true
}

export { validateURL }

// dns.lookup() runs getaddrinfo() on libuv's small thread pool, where a lookup
// can neither be cancelled nor timed out, so a few slow names chosen by clients
// would stall every lookup in the process. Ask the DNS servers directly instead.
const resolver = new Resolver({ timeout: 2000, tries: 2 })

type Lookup = (
  hostname: string,
  options: dns.LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | dns.LookupAddress[],
    family?: number,
  ) => void,
) => void

// c-ares applies timeout x tries to every configured DNS server, and a server
// may drop AAAA (or A) queries entirely. So once one address family has
// answered, wait only briefly for the other, and give up on a name after a
// deadline, well within got's lookup timeout.
const OTHER_FAMILY_GRACE_MS = 300
const RESOLVE_DEADLINE_MS = 5_000

export async function resolveAddresses(
  hostname: string,
  family: 0 | 4 | 6,
): Promise<dns.LookupAddress[]> {
  const queries: [4 | 6, Promise<string[]>][] = []
  if (family !== 6) queries.push([4, resolver.resolve4(hostname)])
  if (family !== 4) queries.push([6, resolver.resolve6(hostname)])
  const found: Record<4 | 6, string[]> = { 4: [], 6: [] }
  const errors: unknown[] = []
  let settled = 0
  await new Promise<void>((resolve) => {
    let grace: NodeJS.Timeout | undefined
    const deadline = setTimeout(resolve, RESOLVE_DEADLINE_MS)
    const finish = () => {
      clearTimeout(deadline)
      clearTimeout(grace)
      resolve()
    }
    for (const [queryFamily, query] of queries) {
      query.then(
        (addresses) => {
          found[queryFamily] = addresses
          settled++
          if (settled === queries.length) finish()
          else if (addresses.length > 0) {
            grace ??= setTimeout(finish, OTHER_FAMILY_GRACE_MS)
          }
        },
        (err: unknown) => {
          errors.push(err)
          settled++
          if (settled === queries.length) finish()
        },
      )
    }
  })
  const addresses = [
    ...found[4].map((address) => ({ address, family: 4 })),
    ...found[6].map((address) => ({ address, family: 6 })),
  ]
  if (addresses.length > 0) return addresses
  // like dns.lookup(): a name without addresses is ENOTFOUND
  const codes = errors.map(
    (err) => (err as NodeJS.ErrnoException | undefined)?.code,
  )
  const timedOut = settled < queries.length || codes.includes('ETIMEOUT')
  const code = timedOut ? 'ETIMEOUT' : 'ENOTFOUND'
  throw Object.assign(new Error(`getaddrinfo ${code} ${hostname}`), {
    code,
    hostname,
    // Keep the lookup code for existing callers such as WebDAV. URL imports
    // need to distinguish a failed DNS query from a name with no addresses.
    dnsQueryFailed: codes.some((c) => c !== 'ENOTFOUND' && c !== 'ENODATA'),
  })
}

const resolveFromDnsServers: Lookup = (hostname, options, callback) => {
  const { family } = options
  resolveAddresses(
    hostname,
    family === 4 || family === 'IPv4'
      ? 4
      : family === 6 || family === 'IPv6'
        ? 6
        : 0,
  ).then(
    (addresses) => {
      const [first] = addresses
      if (options.all || !first) callback(null, addresses)
      else callback(null, first.address, first.family)
    },
    (err) => callback(err, options.all ? [] : ''),
  )
}

/**
 * Returns http Agent that will prevent requests to private IPs (to prevent SSRF)
 */
function getProtectedHttpAgent({
  protocol,
  allowLocalIPs,
}: {
  protocol: 'http'
  allowLocalIPs: boolean
}): typeof http.Agent
function getProtectedHttpAgent({
  protocol,
  allowLocalIPs,
}: {
  protocol: 'https'
  allowLocalIPs: boolean
}): typeof https.Agent
function getProtectedHttpAgent({
  protocol,
  allowLocalIPs,
}: {
  protocol: string
  allowLocalIPs: boolean
}): typeof http.Agent | typeof https.Agent
function getProtectedHttpAgent({
  protocol,
  allowLocalIPs,
}: {
  protocol: string
  allowLocalIPs: boolean
}): typeof http.Agent | typeof https.Agent {
  // Allowed local IPs mean a dev setup, where names often live in /etc/hosts.
  const lookup: Lookup = allowLocalIPs ? dns.lookup : resolveFromDnsServers
  const dnsLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, options, (err, addresses, maybeFamily) => {
      if (err) {
        callback(err, addresses, maybeFamily)
        return
      }

      const toValidate = Array.isArray(addresses)
        ? addresses
        : [{ address: addresses, family: maybeFamily ?? 0 }]

      // because dns.lookup seems to be called with option `all: true`, if we are on an ipv6 system,
      // `addresses` could contain a list of ipv4 addresses as well as ipv6 mapped addresses (rfc6052) which we cannot allow
      // however we should still allow any valid ipv4 addresses, so we filter out the invalid addresses
      const validAddresses = allowLocalIPs
        ? toValidate
        : toValidate.filter(({ address }) => !isDisallowedIP(address))

      const [firstValidAddress] = validAddresses
      // and check if there's anything left after we filtered:
      if (firstValidAddress == null) {
        callback(
          new Error(
            `Forbidden resolved IP address ${hostname} -> ${toValidate.map(({ address }) => address).join(', ')}`,
          ),
          addresses,
          maybeFamily,
        )
        return
      }

      const ret = Array.isArray(addresses)
        ? validAddresses
        : firstValidAddress.address
      callback(err, ret, maybeFamily)
    })
  }

  // IncomingMessage inherits the socket's byte limit. Keep its queue small
  // even when a server sends a separate buffer for every byte.
  const connectionOptions = { lookup: dnsLookup, highWaterMark: 4096 }

  const shouldBlockHost = (host: string | null | undefined): host is string =>
    host != null && ipaddr.isValid(host) && isDisallowedIP(host)

  if (protocol.startsWith('https')) {
    return class HttpsAgent extends https.Agent {
      override createConnection(
        options: https.RequestOptions,
        callback?: (err: Error | null, stream: Duplex) => void,
      ): Duplex | null | undefined {
        if (!allowLocalIPs && shouldBlockHost(options.host)) {
          const socket = undefined as unknown as Duplex // not sure about this but it's how it always worked
          callback?.(new Error(FORBIDDEN_IP_ADDRESS), socket)
          return socket
        }
        // Node configures TLS 1.3 suites separately. A list containing only
        // those suites must not acquire an empty TLS 1.2 cipher selection.
        const ciphers = options.ciphers || tls.DEFAULT_CIPHERS
        const onlyTLS13 = ciphers
          .split(':')
          .every((name) => /^!?TLS_/.test(name))
        const connection = {
          ...options,
          ...connectionOptions,
          ciphers: onlyTLS13 ? ciphers : `${ciphers}:!kDHE`,
        }
        try {
          return super.createConnection(connection, callback)
        } catch (error) {
          // OpenSSL rejects an empty legacy list during setup, before a
          // socket opens. Retry only with TLS 1.3, keeping OpenSSL's full
          // configuration so it still applies directives and rejects errors.
          if (
            onlyTLS13 ||
            options.secureProtocol ||
            (options.maxVersion ?? tls.DEFAULT_MAX_VERSION) !== 'TLSv1.3' ||
            (error as NodeJS.ErrnoException).code !== 'ERR_SSL_NO_CIPHER_MATCH'
          ) {
            throw error
          }
          return super.createConnection(
            { ...connection, ciphers, minVersion: 'TLSv1.3' },
            callback,
          )
        }
      }
    }
  }

  return class HttpAgent extends http.Agent {
    override createConnection(
      options: http.ClientRequestArgs,
      callback?: (err: Error | null, stream: Duplex) => void,
    ): Duplex | null | undefined {
      if (!allowLocalIPs && shouldBlockHost(options.host)) {
        const socket = undefined as unknown as Duplex // not sure about this but it's how it always worked
        callback?.(new Error(FORBIDDEN_IP_ADDRESS), socket)
        return socket
      }
      return super.createConnection(
        { ...options, ...connectionOptions },
        callback,
      )
    }
  }
}

export { getProtectedHttpAgent }

/**
 * Timeouts for requests to client-chosen servers (URL import, WebDAV). A
 * server that accepts the connection and never answers used to pin a socket
 * and its memory indefinitely. These bound the phases up to the response
 * headers; `read` is deliberately left unbounded, since a legitimate download
 * may be slow.
 */
export const UPSTREAM_TIMEOUTS = {
  lookup: 10_000,
  connect: 10_000,
  secureConnect: 10_000,
  response: 30_000,
} as const

function getProtectedGot({ allowLocalIPs }: { allowLocalIPs: boolean }) {
  const HttpAgent = getProtectedHttpAgent({ protocol: 'http', allowLocalIPs })
  const HttpsAgent = getProtectedHttpAgent({
    protocol: 'https',
    allowLocalIPs,
  })
  const httpAgent = new HttpAgent()
  const httpsAgent = new HttpsAgent()

  return got.extend({
    agent: { http: httpAgent, https: httpsAgent },
    timeout: { ...UPSTREAM_TIMEOUTS },
  })
}

export { getProtectedGot }

// Preserve a trailing '?' on WebDAV requests, including redirect targets.
// For every other URL, let got use its default request function.
export const requestWithEmptyQuery: RequestFunction = (
  url,
  options,
  callback,
) => {
  if (!hasEmptyQuery(url)) return undefined
  const transport = url.protocol === 'https:' ? https : http
  const target = { ...options, path: `${url.pathname}?` }
  return transport.request(url, target, callback)
}

export const MAX_REDIRECTS = 10

const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'host'])

function stripCredentialHeaders(headers: unknown): Record<string, unknown> {
  if (headers == null || typeof headers !== 'object') return {}
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !CREDENTIAL_HEADERS.has(name.toLowerCase()),
    ),
  )
}

/**
 * Opens a got stream to a client-chosen URL and resolves once response headers
 * are in, following redirects here rather than in got.
 *
 * got follows a redirect by draining the 3xx body and, when the next hop or
 * the Location URL fails, buffers whatever is left of that (decompressed) body
 * with no limit. The same happens for 4xx/5xx with throwHttpErrors. A hostile
 * server turns a 1 KB compressed body into gigabytes and aborts the process.
 * Here every 3xx response is destroyed before the next request, each hop's URL
 * is validated, and non-2xx responses are handed back for the caller to drop.
 */
export async function openProtectedStream(
  url: string,
  allowLocalIPs: boolean,
  options: Record<string, unknown> = {},
  {
    supportedEncodings = [],
    allowEncodedNoContent = false,
    maxRedirectLength,
  }: {
    supportedEncodings?: readonly string[]
    allowEncodedNoContent?: boolean
    maxRedirectLength?: number
  } = {},
): Promise<{ stream: ReturnType<typeof got.stream>; response: Response }> {
  const protectedGot = getProtectedGot({ allowLocalIPs })
  let currentUrl = url
  let hopOptions = options
  for (let hop = 0; ; hop++) {
    const stream = protectedGot.stream(currentUrl, {
      ...hopOptions,
      throwHttpErrors: false,
      followRedirect: false,
      // Imports need the original bytes. Decoders allocate substantial state
      // even while a progress socket has not connected and the body is paused.
      decompress: false,
      headers: Object.assign({}, hopOptions['headers'], {
        'accept-encoding': 'identity',
      }),
    })
    const response = await new Promise<Response>((resolve, reject) => {
      stream.once('response', resolve)
      stream.once('error', reject)
      stream.once('upgrade', (_response, socket: Duplex) => {
        socket.destroy()
        const error = new Error('Upstream protocol upgrades are not supported')
        stream.destroy(error)
        reject(error)
      })
    })
    const encoding = response.headers['content-encoding']?.toLowerCase() ?? ''
    if (
      response.statusCode >= 200 &&
      response.statusCode < 300 &&
      !(allowEncodedNoContent && [204, 205].includes(response.statusCode)) &&
      isCompressed(encoding) &&
      !supportedEncodings.includes(encoding)
    ) {
      stream.destroy()
      throw new Error('Encoded upstream responses are not supported')
    }
    const { statusCode } = response
    const location = response.headers['location']
    if (statusCode >= 300 && statusCode < 400 && location != null) {
      stream.destroy()
      if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects')
      if (maxRedirectLength != null && location.length > maxRedirectLength) {
        throw new Error('Redirected to an invalid URL')
      }
      const nextUrl = new URL(location, currentUrl)
      if (!validateURL(nextUrl.href, allowLocalIPs, maxRedirectLength)) {
        throw new Error('Redirected to an invalid URL')
      }
      if (nextUrl.origin !== new URL(currentUrl).origin) {
        // Like got: credentials given for one origin must not follow a
        // redirect to another (e.g. the Google Photos bearer token).
        hopOptions = {
          ...hopOptions,
          headers: stripCredentialHeaders(hopOptions['headers']),
        }
      }
      currentUrl = nextUrl.href
      continue
    }
    return { stream, response }
  }
}

/** Content-Length as a number, or undefined when absent or not a length. */
export function sizeFromHeaders(
  headers: Record<string, string | string[] | undefined>,
): number | undefined {
  const raw = headers['content-length']
  const size = typeof raw === 'string' ? parseInt(raw, 10) : NaN
  return !Number.isNaN(size) && size >= 0 ? size : undefined
}

/**
 * Gets the size and content type of a url's content
 *
 * @param url - The URL to inspect.
 * @param allowLocalIPs - Whether to allow local addresses (disables SSRF protection).
 * @param options - Extra request options passed to got.
 */
export async function getURLMeta(
  url: string,
  allowLocalIPs = false,
  options: Record<string, unknown> | undefined = undefined,
) {
  type UrlMetaWithStatus = {
    name: string
    type: string | undefined
    size: number | null
    statusCode: number
  }

  async function requestWithMethod(
    method: 'HEAD' | 'GET',
  ): Promise<UrlMetaWithStatus> {
    const { stream, response } = await openProtectedStream(url, allowLocalIPs, {
      method,
      ...options,
    })
    // No need to get the rest of the response, as we only want header (not really relevant for HEAD, but why not)
    stream.destroy()

    // Can be undefined for unknown length URLs, e.g. transfer-encoding: chunked
    const contentLengthHeader = response.headers['content-length']
    const contentLength =
      contentLengthHeader != null ? parseInt(contentLengthHeader, 10) : NaN
    // If Content-Disposition with file name is missing, fallback to the URL path for the name,
    // but if multiple files are served via query params like foo.com?file=file-1, foo.com?file=file-2,
    // we add random string to avoid duplicate files
    const contentDispositionHeader = response.headers['content-disposition']
    let filename: string | undefined
    if (contentDispositionHeader != null) {
      const parsed = contentDisposition.parse(contentDispositionHeader)
      const maybeFilename = parsed.parameters['filename']
      if (maybeFilename != null) {
        filename = maybeFilename
      }
    }
    // The URL the client gave us, as before: `url` is what got reported as
    // `requestUrl` when it followed redirects itself.
    if (!filename) filename = path.basename(url)

    return {
      name: filename,
      type: response.headers['content-type'],
      size: Number.isNaN(contentLength) ? null : contentLength,
      statusCode: response.statusCode,
    }
  }

  // We prefer to use a HEAD request, as it doesn't download the content. If the URL doesn't
  // support HEAD, or doesn't follow the spec and provide the correct Content-Length, we
  // fallback to GET.
  let urlMeta = await requestWithMethod('HEAD')

  // If HTTP error response, we retry with GET, which may work on non-compliant servers
  // (e.g. HEAD doesn't work on signed S3 URLs)
  // We look for status codes in the 400 and 500 ranges here, as 3xx errors are
  // unlikely to have to do with our choice of method
  if (urlMeta.statusCode >= 400 || urlMeta.size === 0 || urlMeta.size == null) {
    urlMeta = await requestWithMethod('GET')
  }

  if (urlMeta.statusCode >= 300) {
    throw new HttpError({
      statusCode: urlMeta.statusCode,
      responseJson: undefined,
    })
  }

  const { name, size, type } = urlMeta
  return { name, size, type }
}
