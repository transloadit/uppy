import type { CompanionInitOptions } from '../src/schemas/companion.js'

import { randomUUID } from 'node:crypto'
import { createServer, request as httpRequest } from 'node:http'
import { gzipSync } from 'node:zlib'

import express from 'express'
import session from 'express-session'
import nock from 'nock'
import request from 'supertest'
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'

import { app as companionApp } from '../dist/companion.js'
import { takeAuthCallback } from '../dist/server/auth-callback.js'
import emitter from '../dist/server/emitter/index.js'
import {
  generateEncryptedAuthToken,
  generateEncryptedToken,
} from '../dist/server/helpers/jwt.js'
import { guardGrantInput } from '../dist/server/helpers/oauth-boundaries.js'
import { decodeState, encodeState } from '../dist/server/helpers/oauth-state.js'
import Provider from '../dist/server/provider/Provider.js'
import standalone from '../dist/standalone/index.js'
import { setDefaultEnv } from './mockserver.js'

vi.mock('express-prom-bundle')
afterEach(() => {
  nock.cleanAll()
  vi.unstubAllEnvs()
})

const tenantA = 'http://tenant-a.test'
const tenantB = 'http://tenant-b.test'
const secret = 'test-secret'

// what a socket that subscribes late still receives
const retainedCallback = (token: string) =>
  takeAuthCallback(token, {
    secret,
    filePath: './test/output',
    server: { protocol: 'http', host: 'localhost:3020' },
  })

class LegacyProvider extends Provider {
  static override get oauthProvider() {
    return 'legacy'
  }
}

function embedded(
  options: Partial<CompanionInitOptions> = {},
  host: { before?: express.RequestHandler } = {},
) {
  const app = express()
  if (host.before) app.use(host.before)
  // Deliberately parse first, as in an embedding application.
  app.use(express.json())
  app.use(session({ secret, resave: false, saveUninitialized: false }))
  app.post('/seed/:origin', (req, res) => {
    req.session.grant = {
      provider: 'dropbox',
      state: 'csrf-state',
      dynamic: {
        state: encodeState(
          {
            id: 'flow',
            origin: req.params['origin'],
            ...(typeof req.query['authCallbackToken'] === 'string' && {
              authCallbackToken: req.query['authCallbackToken'],
            }),
            ...(typeof req.query['allowedOrigin'] === 'string' && {
              customerDefinedAllowedOrigins: [req.query['allowedOrigin']],
            }),
          },
          secret,
        ),
      },
      response: { access_token: 'own-access-token' },
    }
    res.end()
  })
  app.use(
    companionApp({
      secret,
      preAuthSecret: 'preauth',
      filePath: './test/output',
      metrics: false,
      server: { protocol: 'http', host: 'localhost:3020' },
      providerOptions: {
        dropbox: { key: 'trusted-key', secret: 'trusted-secret' },
      },
      corsOrigins: [tenantA, tenantB],
      ...options,
    }).app,
  )
  // a host route mounted after Companion
  app.post('/host', (_req, res) => res.sendStatus(204))
  return app
}

describe('OAuth request boundaries', () => {
  test('rejects an encoded body already inflated by the host parser', async () => {
    const server = createServer(embedded())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    onTestFinished(() => {
      server.closeAllConnections()
      server.close()
    })
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP server')
    const body = gzipSync(JSON.stringify({ state: 'a'.repeat(7000) }))
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/connect/dropbox',
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-encoding': 'gzip',
            'content-length': body.length,
          },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end(body)
    })
    expect(status).toBe(415)
  })

  test('rejects unknown, nested and excessive Grant input before it reaches the session', async () => {
    const app = embedded()
    await request(app)
      .post('/connect/dropbox')
      .send({ payload: 'unused' })
      .expect(400)
    await request(app)
      .post('/connect/dropbox')
      .send({ state: { nested: 'value' } })
      .expect(400)
    await request(app)
      .post('/connect/dropbox')
      .send({ state: 'a'.repeat(8193) })
      .expect(413)
    await request(app)
      .get('/connect/dropbox')
      .query({ state: 'a'.repeat(8193) })
      .expect(413)
    await request(app).post('/connect/dropbox').expect(400)
    await request(app).get('/connect/unknown').expect(400)
    await request(app).get('/connect/dropbox').expect(302)
  })

  test('accepts provider-specific callback parameters, bounded by type and size', async () => {
    const guard = guardGrantInput(() => [])
    const run = async (query: Record<string, unknown>) => {
      let status: number | undefined
      const next = vi.fn()
      await guard(
        {
          params: { oauthProvider: 'google', override: 'callback' },
          query,
        } as never,
        { sendStatus: (code: number) => (status = code) } as never,
        next,
      )
      return status ?? (next.mock.calls.length === 1 ? 'next' : undefined)
    }
    // Google adds `iss` (RFC 9207)
    expect(
      await run({
        code: 'code',
        state: 'state',
        scope: 'drive.readonly',
        authuser: '0',
        prompt: 'consent',
        iss: 'https://accounts.google.com',
      }),
    ).toBe('next')
    // Facebook's error callback
    expect(
      await run({
        error: 'access_denied',
        error_code: '200',
        error_description: 'Permissions error',
        error_reason: 'user_denied',
        state: 'state',
      }),
    ).toBe('next')
    expect(await run({ state: { nested: 'value' } })).toBe(400)
    expect(await run({ code: 'a'.repeat(8193) })).toBe(413)
  })

  test('tells the waiting Uppy client when a callback is rejected', async () => {
    const agent = request.agent(embedded())
    const authCallbackToken = randomUUID()
    await agent
      .post(`/seed/${encodeURIComponent(tenantA)}`)
      .query({ authCallbackToken })
      .expect(200)
    const messages: unknown[] = []
    await emitter().on(authCallbackToken, (message) => messages.push(message))
    // rejected by the input guard
    await agent.get('/connect/dropbox/callback?code=a&code=b').expect(400)
    // a callback with neither a code nor an error
    await agent.get('/connect/dropbox/callback').expect(400)
    expect(messages).toEqual([{ error: true }, { error: true }])
    expect(await retainedCallback(authCallbackToken)).toEqual({
      error: true,
    })
  })

  test('a rejected callback after send-token does not undo the delivered login', async () => {
    const agent = request.agent(embedded())
    const authCallbackToken = randomUUID()
    await agent
      .post(`/seed/${encodeURIComponent(tenantA)}`)
      .query({ authCallbackToken })
      .expect(200)
    const callback = await agent.get('/dropbox/callback').expect(302)
    const location = new URL(callback.get('location') ?? '')
    const uppyAuthToken = location.searchParams.get('uppyAuthToken')
    await agent.get(`${location.pathname}${location.search}`).expect(200)
    // e.g. the user reloads the provider's callback URL
    await agent.get('/connect/dropbox/callback').expect(400)
    expect(await retainedCallback(authCallbackToken)).toEqual({
      token: uppyAuthToken,
    })
  })

  test('still answers 400 to a rejected callback when the session state is not ours', async () => {
    const agent = request.agent(embedded())
    // Grant stores a `state` given to /connect in the session as is
    await agent.get('/connect/dropbox?state=garbage').expect(302)
    await agent.get('/connect/dropbox/callback?code=a&code=b').expect(400)
    await agent.get('/connect/dropbox/callback').expect(400)
  })

  test('a rejected callback answers older clients with the legacy error page', async () => {
    const agent = request.agent(embedded())
    // no authCallbackToken: an Uppy client that waits for a postMessage
    await agent.post(`/seed/${encodeURIComponent(tenantA)}`).expect(200)
    const response = await agent
      .get('/connect/dropbox/callback?code=a&code=b')
      .expect(400)
    expect(response.text).toContain('postMessage')
    // the serializer escapes the slashes
    expect(response.text).toContain('tenant-a.test')
  })

  test('tells the waiting Uppy client when send-token refuses its origin', async () => {
    const agent = request.agent(embedded({ corsOrigins: [tenantA] }))
    const authCallbackToken = randomUUID()
    await agent
      .post(`/seed/${encodeURIComponent(tenantB)}`)
      .query({ authCallbackToken })
      .expect(200)
    const messages: unknown[] = []
    await emitter().on(authCallbackToken, (message) => messages.push(message))
    const callback = await agent.get('/dropbox/callback').expect(302)
    const location = new URL(callback.get('location') ?? '')
    await agent.get(`${location.pathname}${location.search}`).expect(403)
    expect(messages).toEqual([{ error: true }])
    expect(await retainedCallback(authCallbackToken)).toEqual({
      error: true,
    })
  })

  test.each([
    ['the customer origin list', {}, { allowedOrigin: tenantA }],
    ['corsOrigins', { corsOrigins: [tenantA] }, {}],
  ])(
    'send-token still refuses an origin not in %s when publishing the failure fails',
    async (_name, options, seedQuery) => {
      const agent = request.agent(embedded(options))
      const authCallbackToken = randomUUID()
      await agent
        .post(`/seed/${encodeURIComponent(tenantB)}`)
        .query({ authCallbackToken, ...seedQuery })
        .expect(200)
      await emitter().on(authCallbackToken, () => {
        throw new Error('publication failed')
      })
      const callback = await agent.get('/dropbox/callback').expect(302)
      const location = new URL(callback.get('location') ?? '')
      // the error page closes the window, which the client notices
      const response = await agent
        .get(`${location.pathname}${location.search}`)
        .expect(403)
      expect(response.text).toContain('Authentication failed')
    },
  )

  test('send-token refuses an origin outside the customer origin list', async () => {
    const agent = request.agent(embedded())
    const authCallbackToken = randomUUID()
    await agent
      .post(`/seed/${encodeURIComponent(tenantA)}`)
      .query({ authCallbackToken, allowedOrigin: tenantB })
      .expect(200)
    const messages: unknown[] = []
    await emitter().on(authCallbackToken, (message) => messages.push(message))
    const callback = await agent.get('/dropbox/callback').expect(302)
    const location = new URL(callback.get('location') ?? '')
    const uppyAuthToken = location.searchParams.get('uppyAuthToken') ?? ''
    expect(uppyAuthToken).not.toBe('')
    const response = await agent
      .get(`${location.pathname}${location.search}`)
      .expect(403)
    expect(response.text).not.toContain(uppyAuthToken)
    expect(messages).toEqual([{ error: true }])
    expect(await retainedCallback(authCallbackToken)).toEqual({
      error: true,
    })
  })

  test.each([
    ['corsOrigins', { corsOrigins: [tenantA] }, {}],
    ['the customer origin list', {}, { allowedOrigin: tenantA }],
  ])(
    'send-token refusing an origin not in %s answers older clients with the legacy error page',
    async (_name, options, seedQuery) => {
      const agent = request.agent(embedded(options))
      // no authCallbackToken: an Uppy client that waits for a postMessage
      await agent
        .post(`/seed/${encodeURIComponent(tenantB)}`)
        .query(seedQuery)
        .expect(200)
      const callback = await agent.get('/dropbox/callback').expect(302)
      const location = new URL(callback.get('location') ?? '')
      const uppyAuthToken = location.searchParams.get('uppyAuthToken') ?? ''
      expect(uppyAuthToken).not.toBe('')
      const response = await agent
        .get(`${location.pathname}${location.search}`)
        .expect(403)
      expect(response.text).toContain('postMessage')
      expect(response.text).toContain('{"error":true}')
      // the serializer escapes the slashes
      expect(response.text).toContain('tenant-b.test')
      expect(response.text).not.toContain(uppyAuthToken)
    },
  )

  test('saves the client origin when the host sets its own Access-Control-Allow-Origin', async () => {
    const app = embedded(
      {},
      {
        // as examples/companion does
        before: (_req, res, next) => {
          res.setHeader('Access-Control-Allow-Origin', '*')
          next()
        },
      },
    )
    const response = await request(app)
      .get('/dropbox/connect')
      .query({ state: btoa(JSON.stringify({ origin: tenantA })) })
      .expect(302)
    const location = new URL(response.get('location') ?? '', 'http://x')
    const state = location.searchParams.get('state')
    expect(state && decodeState(state, secret).origin).toBe(tenantA)
  })

  test('leaves the encoding of host routes after Companion alone', async () => {
    await request(embedded())
      .post('/host')
      .set('content-type', 'application/octet-stream')
      .set('content-encoding', 'gzip')
      .send(gzipSync('{}'))
      .expect(204)
  })

  // Grant also accepts these, as a plain JS config may pass them
  const legacyConfig = (config: Record<string, unknown>) =>
    ({
      oauth: 2,
      authorize_url: 'http://auth.test/authorize',
      access_url: 'http://auth.test/token',
      key: 'key',
      secret: 'secret',
      ...config,
    }) as never

  test.each([
    ['`dynamic: true`', { dynamic: true }, '/connect/legacy'],
    [
      '`state` in `dynamic`',
      { dynamic: ['state', 'nonce'] },
      '/connect/legacy',
    ],
    [
      '`dynamic: true` in an override',
      { overrides: { tenant: { dynamic: true } } },
      '/connect/legacy/tenant',
    ],
    [
      '`dynamic: true` in overrides given as a list',
      { overrides: [{ dynamic: true }] },
      '/connect/legacy/0',
    ],
  ])(
    'keeps its own CSRF state for a custom provider with %s',
    async (_name, config, connectPath) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const app = embedded({
        customProviders: {
          legacy: { module: LegacyProvider, config: legacyConfig(config) },
        },
      })
      expect(log.mock.calls.flat().join(' ')).toContain('startup.grant.dynamic')
      const response = await request(app)
        .get(connectPath)
        .query({ state: 'chosen-by-the-request' })
        .expect(302)
      const location = new URL(response.get('location') ?? '')
      expect(`${location.origin}${location.pathname}`).toBe(
        'http://auth.test/authorize',
      )
      // Grant's random state, not the one the request passed
      expect(location.searchParams.get('state')).toMatch(/^[0-9a-f]{40}$/)
      // Companion's own flow still starts
      const connect = await request(app).get('/legacy/connect').expect(302)
      expect(connect.get('location')).toContain('/connect/legacy?state=')
    },
  )

  test.each([false, 'subdomain', { subdomain: true }])(
    'connects a custom provider with `dynamic: %j`',
    async (dynamic) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const app = embedded({
        customProviders: {
          legacy: { module: LegacyProvider, config: legacyConfig({ dynamic }) },
        },
      })
      // `false` is Grant's own way to say none
      expect(
        log.mock.calls.flat().join(' ').includes('startup.grant.dynamic'),
      ).toBe(dynamic !== false)
      await request(app).get('/connect/legacy').expect(302)
      await request(app).get('/legacy/connect').expect(302)
    },
  )

  test('keeps its own OIDC nonce for a custom provider with `nonce` in `dynamic`', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const app = embedded({
      customProviders: {
        legacy: {
          module: LegacyProvider,
          config: legacyConfig({ nonce: true, dynamic: ['nonce'] }),
        },
      },
    })
    // `nonce` is no longer a dynamic field, so the input guard refuses it
    await request(app)
      .get('/connect/legacy')
      .query({ nonce: 'chosen-by-the-request' })
      .expect(400)
    const response = await request(app).get('/connect/legacy').expect(302)
    // Grant's random nonce
    expect(
      new URL(response.get('location') ?? '').searchParams.get('nonce'),
    ).toMatch(/^[0-9a-f]{40}$/)
  })

  test('keeps the dynamic fields a custom provider lists', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const app = embedded({
      customProviders: {
        legacy: {
          module: LegacyProvider,
          config: legacyConfig({
            authorize_url: 'http://[subdomain].auth.test/authorize',
            dynamic: ['subdomain'],
          }),
        },
      },
    })
    expect(log.mock.calls.flat().join(' ')).not.toContain(
      'startup.grant.dynamic',
    )
    const response = await request(app)
      .get('/legacy/connect')
      .query({ subdomain: 'tenant' })
      .expect(302)
    const grantResponse = await request(app)
      .get(new URL(response.get('location') ?? '').pathname)
      .query(new URL(response.get('location') ?? '').searchParams.toString())
      .expect(302)
    expect(grantResponse.get('location')).toMatch(
      /^http:\/\/tenant\.auth\.test\/authorize\?/,
    )
  })

  test('uses the pending provider rather than an OAuth 1 URL exemption', async () => {
    const app = embedded({
      customProviders: {
        legacy: { module: LegacyProvider, config: { oauth: 1 } },
      },
    })
    const agent = request.agent(app)
    await agent.post(`/seed/${encodeURIComponent(tenantA)}`).expect(200)
    await agent
      .get('/connect/legacy/callback?access_token=attacker')
      .expect(400)
  })

  test('a fetch from another allowed tenant cannot consume the callback or send-token', async () => {
    const agent = request.agent(embedded())
    await agent.post(`/seed/${encodeURIComponent(tenantA)}`).expect(200)
    await agent
      .get('/dropbox/callback')
      .set('Origin', tenantB)
      .set('Sec-Fetch-Mode', 'cors')
      .expect(403)
    const callback = await agent
      .get('/dropbox/callback')
      .set('Sec-Fetch-Mode', 'navigate')
      .expect(302)
    const location = new URL(callback.get('location') ?? '')
    const target = `${location.pathname}${location.search}`
    await agent.get(target).set('Origin', tenantB).expect(403)
    const handoff = await agent
      .get(target)
      .set('Sec-Fetch-Mode', 'navigate')
      .expect(200)
    expect(handoff.text).toContain('tenant-a.test')
    await agent
      .get('/dropbox/thumbnail/file')
      .set('Origin', tenantB)
      .expect(403)
  })

  test('rechecks the current allowlist before handing off a saved origin', async () => {
    const agent = request.agent(embedded({ corsOrigins: [tenantA] }))
    await agent.post(`/seed/${encodeURIComponent(tenantB)}`).expect(200)
    const callback = await agent.get('/dropbox/callback').expect(302)
    const location = new URL(callback.get('location') ?? '')
    await agent.get(`${location.pathname}${location.search}`).expect(403)
  })

  test('refresh and logout do not take an auth token from the query string', async () => {
    const app = embedded()
    const token = generateEncryptedAuthToken(
      { dropbox: { accessToken: 'own-token' } },
      secret,
    )
    await request(app)
      .post('/dropbox/refresh-token')
      .query({ uppyAuthToken: token })
      .expect(401)
    const logout = await request(app)
      .get('/dropbox/logout')
      .query({ uppyAuthToken: token })
      .expect(200)
    expect(logout.body).toEqual({ ok: true, revoked: false })
    expect(logout.header['set-cookie']).toBeUndefined()
  })

  test('uses fetched app keys and refuses query overrides', async () => {
    const app = embedded({
      providerOptions: { dropbox: { credentialsURL: 'http://keys.test/keys' } },
    })
    const state = encodeState(
      {
        id: 'flow',
        preAuthToken: generateEncryptedToken({ workspace: 'own' }, 'preauth'),
      },
      secret,
    )
    await request(app)
      .get('/connect/dropbox')
      .query({ state, key: 'attacker' })
      .expect(400)
    const endpoint = nock('http://keys.test')
      .post('/keys')
      .reply(200, {
        credentials: { key: 'fetched-key', secret: 'fetched-secret' },
      })
    const response = await request(app)
      .get('/connect/dropbox')
      .query({ state })
      .expect(302)
    expect(
      new URL(response.get('location') ?? '').searchParams.get('client_id'),
    ).toBe('fetched-key')
    expect(endpoint.isDone()).toBe(true)
  })

  test('uses a secure session cookie on HTTPS, keeping the cookie domain, with no anonymous health sessions', async () => {
    setDefaultEnv()
    vi.stubEnv('COMPANION_PROTOCOL', 'https')
    vi.stubEnv('COMPANION_COOKIE_DOMAIN', '.example.test')
    const { app } = standalone({
      secret,
      filePath: './test/output',
      server: { host: 'localhost:3020', protocol: 'https' },
    })
    const health = await request(app).get('/health').expect(200)
    expect(health.header['set-cookie']).toBeUndefined()
    const sessionCookie = async (forwardedProto?: string) => {
      const req = request(app).get('/connect/dropbox')
      if (forwardedProto) req.set('X-Forwarded-Proto', forwardedProto)
      const cookies = (await req.expect(302)).header['set-cookie']
      expect(cookies).toHaveLength(1)
      return cookies?.[0] ?? ''
    }
    const secure = await sessionCookie('https')
    expect(secure).toContain('Secure')
    expect(secure).toContain('SameSite=Lax')
    // COMPANION_OAUTH_DOMAIN setups read the session on another subdomain
    expect(secure).toContain('Domain=.example.test')
    // Behind a proxy that doesn't send X-Forwarded-Proto, the session still works
    const plain = await sessionCookie()
    expect(plain).not.toContain('Secure')
    expect(plain).toContain('Domain=.example.test')
  })
})
