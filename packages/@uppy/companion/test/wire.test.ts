/**
 * Golden wire tests: Companion must answer each recorded request with exactly
 * the recorded response, byte for byte, so that old Uppy versions keep
 * working. The cases are in `@uppy/companion-protocol/test/wire/*.json`, one
 * file per group of endpoints.
 *
 * To add a case, add it to a fixture file without a `response` and run
 * `UPDATE_WIRE_FIXTURES=1 yarn workspace @uppy/companion test wire`: that
 * records the responses of new cases only. A recorded response is never
 * rewritten; if Companion's answer changes, the test fails.
 */
import crypto from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

import { S3Client, S3ServiceException } from '@aws-sdk/client-s3'
import { STSClient } from '@aws-sdk/client-sts'
import merge from 'lodash/merge.js'
import { register } from 'prom-client'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

import * as tokenService from '../dist/server/helpers/jwt.js'
import { getServer } from './mockserver.js'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/**
 * The Companion a case runs against: environment variables, and options
 * merged over what Companion reads from them, where `{ "$fn": value }` stands
 * for a function that returns `value` (such as `getKey`). A case's own
 * setup is merged over its file's, and gets a server of its own.
 */
interface Setup {
  /** `null` unsets a variable. */
  env?: Record<string, string | null>
  options?: Json
}

interface WireCase extends Setup {
  name: string
  note?: string
  /**
   * Response body fields whose text comes from the runtime (Node's own error
   * messages). For these the test checks the fields' presence and type, and
   * the rest of the body as usual.
   */
  varies?: string[]
  /** Sent as the `uppy-auth-token` header, encrypted as Companion does. */
  authToken?: Json
  request: {
    method: 'GET' | 'POST' | 'DELETE'
    path: string
    /** Sent as JSON. */
    body?: Json
    /** Sent as it is, with `contentType`, for bodies that aren't valid JSON. */
    rawBody?: string
    contentType?: string
    /** Pads the body with trailing spaces to this many bytes. */
    padTo?: number
    /** Sends the body gzipped, with `Content-Encoding: gzip`. */
    gzip?: boolean
  }
  /**
   * What the fake AWS (S3 and STS) answers, by command name: one answer, or
   * a list of answers to successive calls. `{ "$date": iso }` stands for a
   * Date, `{ "$error": { name, message, httpStatusCode } }` for a failure.
   */
  aws?: Record<string, Json>
  /** The headers below, and `body` (JSON) or `text` (anything else). */
  response?: {
    status: number
    headers: Record<string, string>
    body?: Json
    text?: string
  }
}

interface WireFixture extends Setup {
  description: string
  /** The clock during recording, which signed URLs depend on. */
  now: string
  cases: WireCase[]
}

/** The response headers that are part of the recorded wire. */
const recordedHeaders = ['content-type', 'cache-control']

const wireDir = new URL('../../companion-protocol/test/wire/', import.meta.url)
const update = process.env['UPDATE_WIRE_FIXTURES'] === '1'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Turns the `$` stand-ins above into what they stand for. */
const revive = (value: Json): unknown => {
  if (Array.isArray(value)) return value.map(revive)
  if (!isRecord(value)) return value
  if (typeof value['$date'] === 'string') return new Date(value['$date'])
  if ('$fn' in value) return () => value['$fn']
  if (isRecord(value['$error'])) {
    const { name, message, httpStatusCode } = value['$error']
    return new S3ServiceException({
      name: String(name),
      message: String(message),
      $fault: 'client',
      $metadata: { httpStatusCode: Number(httpStatusCode) },
    })
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, revive(v)]),
  )
}

/** A fake AWS `send`, and the commands it had no answer for. */
function fakeAws(stubs: WireCase['aws'] = {}) {
  const calls = new Map<string, number>()
  const unexpected: string[] = []
  const send = (command: { constructor: { name: string } }) => {
    const name = command.constructor.name
    const call = calls.get(name) ?? 0
    calls.set(name, call + 1)
    const stub = Array.isArray(stubs[name]) ? stubs[name][call] : stubs[name]
    const answer = stub === undefined ? undefined : revive(stub)
    if (answer === undefined || answer === null) {
      unexpected.push(name)
      return Promise.reject(new Error(`unexpected AWS command ${name}`))
    }
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer)
  }
  return { send, unexpected }
}

/** A Companion server for `setup`; the environment is restored afterwards. */
async function serve({ env, options }: Setup) {
  const saved = { ...process.env }
  // each server registers its metrics globally
  register.clear()
  try {
    return await getServer(
      env,
      options === undefined ? undefined : (revive(options) as never),
    )
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key]
    }
    Object.assign(process.env, saved)
  }
}

type Server = Awaited<ReturnType<typeof getServer>>

function send(server: Server, c: WireCase) {
  const { method, path, body, rawBody, contentType, padTo, gzip } = c.request
  let req =
    request(server)[method.toLowerCase() as 'get' | 'post' | 'delete'](path)
  if (c.authToken !== undefined) {
    req = req.set(
      'uppy-auth-token',
      tokenService.generateEncryptedAuthToken(c.authToken as never, 'secret'),
    )
  }
  if (rawBody === undefined && body === undefined) return req
  let text = rawBody ?? JSON.stringify(body)
  if (padTo !== undefined) text = text.padEnd(padTo, ' ')
  req = req.set(
    'Content-Type',
    contentType ?? (rawBody === undefined ? 'application/json' : 'text/plain'),
  )
  if (!gzip) return req.send(text)
  return req.set('Content-Encoding', 'gzip').send(gzipSync(text))
}

function record(res: request.Response): NonNullable<WireCase['response']> {
  const headers = Object.fromEntries(
    recordedHeaders.flatMap((name) => {
      const value = res.headers[name]
      return typeof value === 'string' ? [[name, value]] : []
    }),
  )
  const json = headers['content-type']?.startsWith('application/json')
  return {
    status: res.status,
    headers,
    ...(json
      ? { body: JSON.parse(res.text) }
      : res.text
        ? { text: res.text }
        : {}),
  }
}

for (const file of readdirSync(wireDir).filter((f) => f.endsWith('.json'))) {
  const fileUrl = new URL(file, wireDir)
  const fixture: WireFixture = JSON.parse(readFileSync(fileUrl, 'utf8'))

  describe(file, () => {
    let fileServer: Server
    beforeAll(async () => {
      fileServer = await serve(fixture)
    })
    afterAll(() => {
      if (update)
        writeFileSync(fileUrl, `${JSON.stringify(fixture, null, 2)}\n`)
    })

    test.each(fixture.cases)('$name', async (c) => {
      const server =
        c.env || c.options
          ? await serve({
              env: { ...fixture.env, ...c.env },
              options: merge({}, fixture.options, c.options),
            })
          : fileServer
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(fixture.now) })
      // the random part of the object keys Companion's default `getKey` makes
      vi.spyOn(crypto, 'randomUUID').mockReturnValue(
        '00000000-0000-4000-8000-000000000000',
      )
      const aws = fakeAws(c.aws)
      for (const Client of [S3Client, STSClient]) {
        vi.spyOn(Client.prototype, 'send').mockImplementation(aws.send as never)
      }
      try {
        const res = await send(server, c)
        expect(aws.unexpected).toEqual([])
        if (!c.response) {
          if (!update) throw new Error('no recorded response, see wire.test.ts')
          c.response = record(res)
          return
        }
        const { body, ...actual } = record(res)
        const { body: expectedBody, ...expected } = c.response
        expect(actual).toEqual(expected)
        if (expectedBody === undefined) {
          expect(body).toBeUndefined()
        } else if (c.varies) {
          const varied = structuredClone(body) as Record<string, Json>
          const want = expectedBody as Record<string, Json>
          for (const key of c.varies) {
            expect(typeof varied[key]).toBe(typeof want[key])
            varied[key] = want[key] ?? null
          }
          // Key order included, so this is as good as byte for byte.
          expect(JSON.stringify(varied)).toBe(JSON.stringify(want))
        } else {
          // Express writes JSON with JSON.stringify, so this is byte for byte.
          expect(res.text).toBe(JSON.stringify(expectedBody))
        }
      } finally {
        vi.restoreAllMocks()
        vi.useRealTimers()
      }
    })
  })
}
