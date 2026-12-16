import type { Server } from 'node:http'
import type { Socket } from 'node:net'

import type { EmitterLike } from '../dist/server/emitter/index.js'

import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'

import express from 'express'
import session from 'express-session'
import { Redis } from 'ioredis'
import request from 'supertest'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'

import { defaultOptions } from '../dist/config/companion.js'
import {
  publishAuthCallback,
  takeAuthCallback,
} from '../dist/server/auth-callback.js'
import sendToken from '../dist/server/controllers/send-token.js'
import redisEmitter from '../dist/server/emitter/redis-emitter.js'
import { generateEncryptedAuthToken } from '../dist/server/helpers/jwt.js'
import { encodeState } from '../dist/server/helpers/oauth-state.js'
import setupSockets from '../dist/server/socket.js'

// Flows are sequential: establish or hold the subscription before switching
// this mocked process singleton to the independent publishing worker.
let bus: EmitterLike
let storage: Redis | undefined
vi.mock('../dist/server/emitter/index.js', () => ({ default: () => bus }))
vi.mock('../dist/server/redis.js', () => ({ client: () => storage }))
vi.mock('express-prom-bundle')

const clients: Redis[] = []
const sockets: WebSocket[] = []
const servers: Server[] = []
const removals: Promise<unknown>[] = []
const options = {
  ...defaultOptions,
  secret: 'secret',
  filePath: './test/output',
  server: { ...defaultOptions.server, host: 'localhost:3020' },
  redisPubSubScope: 'auth-callback-test',
  // required by validateConfig; send-token refuses every origin without it
  corsOrigins: true,
}
const token = generateEncryptedAuthToken(
  { dropbox: { accessToken: 'fixture-token' } },
  'secret',
)

afterEach(async () => {
  vi.useRealTimers()
  for (const item of [...sockets.splice(0), ...servers.splice(0)]) {
    if ('readyState' in item && item.readyState === WebSocket.CLOSED) continue
    const closed = once(item, 'close')
    item.close()
    await closed
  }
  await Promise.all(removals.splice(0))
  for (const client of clients.splice(0)) client.disconnect()
  storage = undefined
  vi.restoreAllMocks()
})

describe.each(['memory', 'redis'] as const)('%s auth callback', (mode) => {
  const run =
    mode === 'redis' && !process.env['COMPANION_REDIS_URL'] ? test.skip : test

  async function start() {
    let publisher: EmitterLike
    let subscriber: EmitterLike
    if (mode === 'redis') {
      storage = new Redis(process.env['COMPANION_REDIS_URL']!)
      clients.push(storage)
      const duplicate = Redis.prototype.duplicate
      vi.spyOn(Redis.prototype, 'duplicate').mockImplementation(function (
        this: Redis,
        ...args
      ) {
        const client = duplicate.apply(this, args)
        clients.push(client)
        return client
      })
      publisher = redisEmitter(storage, options.redisPubSubScope)
      subscriber = redisEmitter(storage, options.redisPubSubScope)
      // Initialize both independent Redis emitters before exercising callback
      // subscription ordering. This does not subscribe to the callback channel.
      for (const events of [publisher, subscriber]) {
        const noop = () => {}
        await events.on('test-ready', noop)
        await events.removeListener('test-ready', noop)
      }
    } else {
      publisher = new EventEmitter()
      subscriber = publisher
    }
    bus = subscriber
    const remove = subscriber.removeListener.bind(subscriber)
    vi.spyOn(subscriber, 'removeListener').mockImplementation((...args) => {
      const result = Promise.resolve(remove(...args))
      removals.push(result)
      return result
    })
    const callbackToken = crypto.randomUUID()
    const state = encodeState(
      {
        id: callbackToken,
        origin: 'http://localhost:3020',
        authCallbackToken: callbackToken,
      },
      'secret',
    )
    const app = express()
    app.use(
      session({ secret: 'fixture', resave: false, saveUninitialized: false }),
    )
    app.get('/send-token', (req, res, next) => {
      req.companion = {
        options,
        authToken: token,
        s3ProviderClients: new Map(),
      }
      // what the OAuth callback leaves for send-token
      req.session.grant = { dynamic: { state }, pendingAuthToken: token }
      return sendToken(req, res, next)
    })
    const server = createServer(app)
    servers.push(server)
    setupSockets(server, options)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing port')
    return {
      callbackToken,
      publisher,
      subscriber,
      callback(status = 200) {
        bus = publisher
        return request(app).get('/send-token').expect(status)
      },
      connect(signal = AbortSignal.timeout(2000)) {
        bus = subscriber
        const socket = new WebSocket(
          `ws://127.0.0.1:${address.port}/api2/auth-callback/token/${callbackToken}`,
        )
        sockets.push(socket)
        return once(socket, 'message', { signal }).then(([message]) =>
          JSON.parse(message.toString()),
        )
      },
    }
  }

  async function connectSubscribed(
    flow: Awaited<ReturnType<typeof start>>,
    signal?: AbortSignal,
  ) {
    const ready = Promise.withResolvers<void>()
    const on = flow.subscriber.on.bind(flow.subscriber)
    vi.spyOn(flow.subscriber, 'on').mockImplementation(async (...args) => {
      await on(...args)
      ready.resolve()
    })
    const result = flow.connect(signal)
    await ready.promise
    return { result }
  }

  run('delivers a callback completed before the socket connects', async () => {
    const flow = await start()
    await flow.callback()
    expect(await flow.connect()).toEqual({ token })
  })

  run('preserves delivery to an already subscribed socket', async () => {
    const flow = await start()
    const { result } = await connectSubscribed(flow)
    await flow.callback()
    expect(await result).toEqual({ token })
  })

  run('accepts the unchanged payload from an older publisher', async () => {
    const flow = await start()
    const { result } = await connectSubscribed(flow)
    await flow.publisher.emit(flow.callbackToken, { token })
    expect(await result).toEqual({ token })
  })

  run('redacts callback tokens from delivery errors', async () => {
    const flow = await start()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const failure = Object.assign(new Error('Redis unavailable'), {
      command: { args: [flow.callbackToken, token] },
    })
    vi.spyOn(flow.subscriber, 'on').mockRejectedValueOnce(failure)
    const controller = new AbortController()
    const result = flow.connect(controller.signal)
    void result.catch(() => {})
    await once(sockets.at(-1)!, 'close')
    controller.abort()
    const output = log.mock.calls.flat().join(' ')
    expect(output).toContain('socket.auth.redis.error')
    expect(output).not.toContain(flow.callbackToken)
    bus = flow.publisher
    vi.spyOn(flow.publisher, 'emit').mockRejectedValueOnce(failure)
    const promise = publishAuthCallback(flow.callbackToken, { token }, options)
    const published = await promise.catch((error: unknown) => error)
    expect(published).toBeInstanceOf(Error)
    expect(JSON.stringify(published)).not.toContain(token)
    expect(JSON.stringify(published)).not.toContain(flow.callbackToken)
  })

  run('removes the retained result when publication fails', async () => {
    const flow = await start()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    bus = flow.publisher
    vi.spyOn(flow.publisher, 'emit').mockRejectedValueOnce(new Error())
    await expect(
      publishAuthCallback(flow.callbackToken, { token }, options),
    ).rejects.toThrow('OAuth callback publication failed')
    expect(await takeAuthCallback(flow.callbackToken, options)).toBeUndefined()
  })

  run(
    'keeps a pending result when a later failure cannot be published',
    async () => {
      const flow = await start()
      vi.spyOn(console, 'log').mockImplementation(() => {})
      await flow.callback()
      bus = flow.publisher
      vi.spyOn(flow.publisher, 'emit').mockRejectedValueOnce(new Error())
      await expect(
        publishAuthCallback(flow.callbackToken, { error: true }, options, {
          keepPending: true,
        }),
      ).rejects.toThrow('OAuth callback publication failed')
      expect(await flow.connect()).toEqual({ token })
    },
  )

  if (mode === 'redis')
    run('responds with a generic error when retention fails', async () => {
      const flow = await start()
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      vi.spyOn(Redis.prototype, 'set').mockRejectedValueOnce(
        Object.assign(new Error('Retained writes unavailable'), {
          command: {
            name: 'set',
            args: [flow.callbackToken, JSON.stringify({ token })],
          },
        }),
      )
      const emit = vi.spyOn(flow.publisher, 'emit')
      const response = await flow.callback(500)
      // fail closed: no live delivery of a result that was not retained
      expect(emit).not.toHaveBeenCalled()
      // the self-closing error page, not Express' default 500
      expect(response.text).toContain('Authentication failed')
      expect(response.text).not.toContain(token)
      expect(response.text).not.toContain(flow.callbackToken)
      const output = log.mock.calls.flat().join(' ')
      expect(output).toContain('auth.callback.retain.error')
      expect(output).not.toContain(token)
      expect(output).not.toContain(flow.callbackToken)
    })

  if (mode === 'redis')
    run(
      'fails within five seconds while Redis does not answer',
      async () => {
        const flow = await start()
        vi.spyOn(console, 'log').mockImplementation(() => {})
        // accepts connections, like a paused Redis, but never answers
        const connections: Socket[] = []
        const silent = createTcpServer((socket) => connections.push(socket))
        silent.listen(0, '127.0.0.1')
        await once(silent, 'listening')
        const address = silent.address()
        if (!address || typeof address === 'string') throw new Error('No port')
        storage = new Redis({ host: '127.0.0.1', port: address.port })
        try {
          const started = Date.now()
          const response = await flow.callback(500)
          const elapsed = Date.now() - started
          expect(response.text).toContain('Authentication failed')
          expect(elapsed).toBeGreaterThanOrEqual(4900)
          // well below ioredis' 10 s connect timeout, with room for slow CI
          expect(elapsed).toBeLessThan(8000)
        } finally {
          storage.disconnect()
          for (const socket of connections) socket.destroy()
          silent.close()
        }
      },
      10_000,
    )

  if (mode === 'redis')
    run('works with a lazily connecting Redis client', async () => {
      const flow = await start()
      storage = new Redis(process.env['COMPANION_REDIS_URL']!, {
        lazyConnect: true,
      })
      clients.push(storage)
      await flow.callback()
      expect(await flow.connect()).toEqual({ token })
    })

  if (mode === 'redis')
    run.each(['stored', 'live'] as const)(
      'closes a socket whose %s replay fails, leaving the result',
      async (when) => {
        const flow = await start()
        vi.spyOn(console, 'log').mockImplementation(() => {})
        const client = storage!
        const original = client.multi.bind(client)
        // a replay (MULTI GET+DEL) whose EXEC fails
        const failing = () => {
          const pipeline = original()
          vi.spyOn(pipeline, 'exec').mockRejectedValue(new Error())
          return pipeline
        }
        const multi = vi.spyOn(client, 'multi')
        const controller = new AbortController()
        let result: Promise<unknown>
        if (when === 'stored') {
          await flow.callback()
          multi.mockImplementationOnce(failing)
          result = flow.connect(controller.signal)
        } else {
          // the replay after subscribing finds nothing; the live one fails
          multi.mockImplementationOnce(original).mockImplementationOnce(failing)
          ;({ result } = await connectSubscribed(flow, controller.signal))
          await flow.callback()
        }
        void result.catch(() => {})
        const socket = sockets.at(-1)!
        if (socket.readyState !== WebSocket.CLOSED) await once(socket, 'close')
        controller.abort()
        await expect(result).rejects.toMatchObject({ name: 'AbortError' })
        expect(await flow.connect()).toEqual({ token })
      },
    )

  run(
    'keeps the result when a socket closes before subscription completes',
    async () => {
      const flow = await start()
      await flow.callback()
      const subscribing = Promise.withResolvers<void>()
      const proceed = Promise.withResolvers<void>()
      const cleaned = Promise.withResolvers<void>()
      const on = flow.subscriber.on.bind(flow.subscriber)
      vi.spyOn(flow.subscriber, 'on').mockImplementation(async (...args) => {
        subscribing.resolve()
        await proceed.promise
        return on(...args)
      })
      const remove = vi
        .mocked(flow.subscriber.removeListener)
        .getMockImplementation()!
      let removals = 0
      vi.spyOn(flow.subscriber, 'removeListener').mockImplementation(
        async (...args) => {
          await remove(...args)
          if (++removals === 2) cleaned.resolve()
        },
      )
      const controller = new AbortController()
      const aborted = expect(
        flow.connect(controller.signal),
      ).rejects.toMatchObject({ name: 'AbortError' })
      await subscribing.promise
      const socket = sockets.at(-1)!
      if (socket.readyState === WebSocket.CONNECTING) await once(socket, 'open')
      const closed = once(socket, 'close')
      socket.close()
      await closed
      proceed.resolve()
      await cleaned.promise
      controller.abort()
      await aborted
      expect(await takeAuthCallback(flow.callbackToken, options)).toEqual({
        token,
      })
    },
  )

  run('keeps a pending result rather than a later failure', async () => {
    const flow = await start()
    await flow.callback()
    bus = flow.publisher
    await publishAuthCallback(flow.callbackToken, { error: true }, options, {
      keepPending: true,
    })
    expect(await flow.connect()).toEqual({ token })
  })

  run(
    'gives an already subscribed socket the pending result rather than a later failure',
    async () => {
      const flow = await start()
      const { result } = await connectSubscribed(flow)
      // a result retained without reaching this socket, e.g. while it was not
      // yet subscribed, published through a bus it does not listen on
      bus = new EventEmitter()
      await publishAuthCallback(flow.callbackToken, { token }, options)
      bus = flow.publisher
      await publishAuthCallback(flow.callbackToken, { error: true }, options, {
        keepPending: true,
      })
      expect(await result).toEqual({ token })
    },
  )

  run('retains a failure when no result is pending', async () => {
    const flow = await start()
    bus = flow.publisher
    await publishAuthCallback(flow.callbackToken, { error: true }, options, {
      keepPending: true,
    })
    expect(await flow.connect()).toEqual({ error: true })
  })

  run('allows only one consumer to take a retained result', async () => {
    const flow = await start()
    await flow.callback()
    const results = await Promise.all([
      takeAuthCallback(flow.callbackToken, options),
      takeAuthCallback(flow.callbackToken, options),
    ])
    expect(results.filter((result) => result !== undefined)).toEqual([
      { token },
    ])
  })

  run('expires an unconsumed result after one minute', async () => {
    const flow = await start()
    if (storage) {
      await flow.callback()
      const [key] = await storage.keys(`*:${flow.callbackToken}`)
      expect(key).toBeDefined()
      expect(await storage.ttl(key!)).toBeGreaterThan(0)
      expect(await storage.ttl(key!)).toBeLessThanOrEqual(60)
      await storage.pexpire(key!, 0)
    } else {
      vi.useFakeTimers()
      const otherToken = crypto.randomUUID()
      await publishAuthCallback(otherToken, { token }, options)
      await publishAuthCallback(flow.callbackToken, { token }, options)
      await vi.advanceTimersByTimeAsync(59_999)
      expect(await takeAuthCallback(otherToken, options)).toEqual({ token })
      await vi.advanceTimersByTimeAsync(1)
    }
    expect(await takeAuthCallback(flow.callbackToken, options)).toBeUndefined()
  })

  run(
    'delivers a callback completed while subscription is pending',
    async () => {
      const flow = await start()
      const subscribing = Promise.withResolvers<void>()
      const proceed = Promise.withResolvers<void>()
      const on = flow.subscriber.on.bind(flow.subscriber)
      vi.spyOn(flow.subscriber, 'on').mockImplementation(async (...args) => {
        subscribing.resolve()
        await proceed.promise
        return on(...args)
      })
      const result = flow.connect()
      await subscribing.promise
      const socket = sockets.at(-1)!
      if (socket.readyState === WebSocket.CONNECTING) await once(socket, 'open')
      await flow.callback()
      proceed.resolve()
      expect(await result).toEqual({ token })
    },
  )
})
