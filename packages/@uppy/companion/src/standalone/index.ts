import type { Express, NextFunction, Response } from 'express'
import type { SessionOptions } from 'express-session'

import type { CompanionInitOptions } from '../schemas/companion.js'
import type { EmitterLike } from '../server/emitter/index.js'
import type { Request } from '../types/express.js'

import { randomUUID } from 'node:crypto'
import qs from 'node:querystring'
import { URL } from 'node:url'

import RedisStore from 'connect-redis'
import express from 'express'
import session from 'express-session'
import morgan from 'morgan'

import * as companion from '../companion.js'
import { isRecord, toError } from '../server/helpers/type-guards.js'
import logger from '../server/logger.js'
import * as redis from '../server/redis.js'
import {
  buildHelpfulStartupMessage,
  generateSecret,
  getCompanionOptions,
} from './helper.js'
import { limitPendingRequests } from './request-limit.js'

// Query string keys whose values should not end up in logging output.
const sensitiveKeys = new Set([
  'access_token',
  'uppyAuthToken',
  'authCallbackToken',
  'code',
  'oauth_token',
  'oauth_verifier',
  'state',
  'uppyPreAuthToken',
])

/**
 * Obscure the contents of query string keys listed in `sensitiveKeys`.
 *
 * Returns a copy of the object with unknown types removed and sensitive values replaced by ***.
 *
 * The input type is more broad that it needs to be, this way typescript can help us guarantee that we're dealing with all
 * possible inputs :)
 *
 * @param rawQuery
 */
function censorQuery(rawQuery: Record<string, unknown>): {
  query: Record<string, string>
  censored: boolean
} {
  const query: Record<string, string> = {}
  let censored = false
  for (const key of Object.keys(rawQuery)) {
    const value = rawQuery[key]
    if (typeof value !== 'string') {
      // A repeated sensitive key parses to an array; still hide it.
      if (Array.isArray(value) && sensitiveKeys.has(key)) {
        query[key] = '********'
        censored = true
      }
      continue
    }
    if (sensitiveKeys.has(key)) {
      // replace logged access token
      query[key] = '********'
      censored = true
    } else {
      query[key] = value
    }
  }
  return { query, censored }
}

/**
 * The access log's `url` token: the request target as sent, with sensitive
 * query values censored.
 *
 * Built from the raw string on purpose. `req.query` and `req.path` are
 * Express 5 getters that re-parse `req.url`; morgan logs from the socket
 * error path when a client aborts, and a target the router has already
 * rewritten (`//x@[a#`) made that re-parse throw ERR_INVALID_URL outside any
 * handler, exiting the process.
 */
export function accessLogUrl(
  req: Partial<Pick<Request, 'originalUrl' | 'url'>>,
): string {
  const raw = req.originalUrl || req.url || '-'
  const queryStart = raw.indexOf('?')
  if (queryStart === -1) return raw
  const { query, censored } = censorQuery(qs.parse(raw.slice(queryStart + 1)))
  return censored ? `${raw.slice(0, queryStart)}?${qs.stringify(query)}` : raw
}

export interface StandaloneServer {
  app: Express
  companionOptions: CompanionInitOptions
  emitter: EmitterLike
}

export default function server(
  inputCompanionOptions?: CompanionInitOptions,
): StandaloneServer {
  const companionOptions = getCompanionOptions(inputCompanionOptions)

  companion.setLoggerProcessName(companionOptions)

  if (!companionOptions.secret)
    companionOptions.secret = generateSecret('secret')
  if (!companionOptions.preAuthSecret)
    companionOptions.preAuthSecret = generateSecret('preAuthSecret')

  const app = express()
  app.use(limitPendingRequests())

  const router = express.Router()

  const serverPath = companionOptions.server.path
  if (serverPath != null) {
    app.use(serverPath, router)
  } else {
    app.use(router)
  }

  router.use((request, response, next) => {
    const headerName = 'X-Request-Id'
    const oldValue = request.get(headerName)
    response.set(headerName, oldValue ?? randomUUID())

    next()
  })
  // log server requests.
  router.use(morgan('combined'))
  morgan.token<Request>('url', accessLogUrl)

  morgan.token('referrer', (req) => {
    const ref = req.headers['referer'] || req.headers['referrer']
    if (typeof ref === 'string') {
      let parsed: URL
      try {
        parsed = new URL(ref)
      } catch {
        return ref
      }
      const rawQuery = qs.parse(parsed.search.replace('?', ''))
      const { query, censored } = censorQuery(rawQuery)
      return censored
        ? `${parsed.href.split('?')[0]}?${qs.stringify(query)}`
        : parsed.href
    }
    return '-'
  })

  router.use((_req, res, next) => {
    // Only pages of the same origin may show Companion in a frame.
    res.setHeader('x-frame-options', 'SAMEORIGIN')
    // Turn off the XSS filter of old browsers, which could itself be abused.
    res.setHeader('x-xss-protection', '0')
    // Browsers must use the declared content type, not guess one.
    res.setHeader('x-content-type-options', 'nosniff')
    // Old Internet Explorer must not open downloads in the site's context.
    res.setHeader('x-download-options', 'noopen')
    next()
  })

  app.disable('x-powered-by')

  const sessionOptions: SessionOptions = {
    secret: companionOptions.secret,
    resave: false,
    saveUninitialized: false,
  }

  const redisClient = redis.client({
    redisUrl: companionOptions.redisUrl,
    redisOptions: companionOptions.redisOptions,
  })
  if (redisClient) {
    sessionOptions.store = new RedisStore({
      client: redisClient,
      prefix:
        process.env['COMPANION_REDIS_EXPRESS_SESSION_PREFIX'] ||
        'companion-session:',
    })
  }

  const cookieOptions: SessionOptions['cookie'] = {
    // AFAIK sessions are only used for the initial oauth2 dance, and not after that.
    // Therefore 10 minutes should be plenty of time for the user to complete the oauth2 dance.
    // we might want to see if we can make grant work without sessions, so we can remove sessions:
    // https://github.com/transloadit/uppy/issues/4394
    // https://github.com/transloadit/api2/pull/8345#pullrequestreview-4552806932
    maxAge: 10 * 60 * 1000,
  }

  // COMPANION_OAUTH_DOMAIN setups read the session on another subdomain.
  if (process.env['COMPANION_COOKIE_DOMAIN']) {
    cookieOptions.domain = process.env['COMPANION_COOKIE_DOMAIN']
  }

  if (companionOptions.server.protocol === 'https') {
    // Secure whenever the request is seen as HTTPS (directly or through
    // X-Forwarded-Proto). An unconditional Secure flag would make express-session
    // silently drop the cookie behind a proxy that doesn't send that header.
    sessionOptions.proxy = true
    cookieOptions.secure = 'auto'
    cookieOptions.sameSite = 'lax'
  }

  sessionOptions.cookie = cookieOptions

  // Session is used for grant redirects, so that we don't need to expose secret tokens in URLs
  // See https://github.com/transloadit/uppy/pull/1668
  // https://github.com/transloadit/uppy/issues/3538#issuecomment-1069232909
  // https://github.com/simov/grant#callback-session
  router.use(session(sessionOptions))

  // Routes
  if (process.env['COMPANION_HIDE_WELCOME'] !== 'true') {
    router.get('/', (_req, res) => {
      res.setHeader('Content-Type', 'text/plain')
      res.send(buildHelpfulStartupMessage(companionOptions))
    })
  }

  // initialize companion
  const { app: companionApp, emitter } = companion.app(companionOptions)

  // add companion to server middleware
  router.use(companionApp)

  // WARNING: This route is added in order to validate your app with OneDrive.
  // Only set COMPANION_ONEDRIVE_DOMAIN_VALIDATION if you are sure that you are setting the
  // correct value for COMPANION_ONEDRIVE_KEY (i.e application ID). If there's a slightest possiblilty
  // that you might have mixed the values for COMPANION_ONEDRIVE_KEY and COMPANION_ONEDRIVE_SECRET,
  // please DO NOT set any value for COMPANION_ONEDRIVE_DOMAIN_VALIDATION
  if (
    process.env['COMPANION_ONEDRIVE_DOMAIN_VALIDATION'] === 'true' &&
    process.env['COMPANION_ONEDRIVE_KEY']
  ) {
    router.get(
      '/.well-known/microsoft-identity-association.json',
      (_req, res) => {
        const content = JSON.stringify({
          associatedApplications: [
            { applicationId: process.env['COMPANION_ONEDRIVE_KEY'] },
          ],
        })
        res.header('Content-Length', `${Buffer.byteLength(content, 'utf8')}`)
        // use writeHead to prevent 'charset' from being appended
        // https://docs.microsoft.com/en-us/azure/active-directory/develop/howto-configure-publisher-domain#to-select-a-verified-domain
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.write(content)
        res.end()
      },
    )
  }

  app.use((_req, res) => {
    return res.status(404).json({ message: 'Not Found' })
  })

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const error = toError(err)
    const status = isRecord(err) ? err['status'] : undefined
    // body-parser (and anything else built on http-errors) marks a client's
    // mistake with `expose`: answer with its status (413, 415, …) instead of
    // a 500, and don't raise an error-level alert for it.
    if (
      isRecord(err) &&
      err['expose'] === true &&
      typeof status === 'number' &&
      status >= 400 &&
      status < 500
    ) {
      logger.warn(error.message, 'root.error', req.id)
      res.status(status).json({ message: error.message, requestId: req.id })
      return
    }
    // if the error is a URIError from the requested URL we only log the error message
    // to avoid uneccessary error alerts
    if (status === 400 && error.name === 'URIError') {
      logger.error(error.message, 'root.error', req.id)
    } else {
      logger.error(err, 'root.error', req.id)
    }
    res.status(500).json({ message: 'Something went wrong', requestId: req.id })
  })

  return { app, companionOptions, emitter }
}
