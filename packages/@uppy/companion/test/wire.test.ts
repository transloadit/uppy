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
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

import { S3Client } from '@aws-sdk/client-s3'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

import { getServer } from './mockserver.js'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

interface WireCase {
  name: string
  note?: string
  /**
   * Response body fields whose text comes from the runtime (Node's own error
   * messages). For these the test checks the fields' presence and type, and
   * the rest of the body as usual.
   */
  varies?: string[]
  request: {
    method: 'GET' | 'POST' | 'DELETE'
    path: string
    /** Sent as JSON. */
    body?: Json
    /** Sent as it is, with `contentType`, for bodies that aren't valid JSON. */
    rawBody?: string
    contentType?: string
  }
  /**
   * What the fake S3 answers, by command name. `{ "$date": iso }` stands for
   * a Date, `{ "$error": { name, message, httpStatusCode } }` for a failure.
   */
  s3?: Record<string, Json>
  response?: { status: number; body: Json }
}

interface WireFixture {
  description: string
  /** The Companion configuration the cases were recorded with. */
  companionEnv: Record<string, string>
  /** The clock during recording, which signed URLs depend on. */
  now: string
  cases: WireCase[]
}

const wireDir = new URL('../../companion-protocol/test/wire/', import.meta.url)
const update = process.env['UPDATE_WIRE_FIXTURES'] === '1'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Turns `{ "$date": iso }` into Dates, as the AWS SDK returns them. */
const revive = (value: Json): unknown => {
  if (Array.isArray(value)) return value.map(revive)
  if (!isRecord(value)) return value
  if (typeof value['$date'] === 'string') return new Date(value['$date'])
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, revive(v)]),
  )
}

function fakeS3(stubs: WireCase['s3'] = {}) {
  return (command: { constructor: { name: string } }) => {
    const name = command.constructor.name
    const stub = stubs[name]
    if (stub === undefined) {
      return Promise.reject(new Error(`unexpected S3 command ${name}`))
    }
    if (isRecord(stub) && isRecord(stub['$error'])) {
      const { name: errorName, message, httpStatusCode } = stub['$error']
      return Promise.reject(
        Object.assign(new Error(String(message)), {
          name: errorName,
          $metadata: { httpStatusCode },
        }),
      )
    }
    return Promise.resolve(revive(stub))
  }
}

function send(server: Awaited<ReturnType<typeof getServer>>, c: WireCase) {
  const { method, path, body, rawBody, contentType } = c.request
  const req =
    request(server)[method.toLowerCase() as 'get' | 'post' | 'delete'](path)
  if (rawBody !== undefined) {
    return req.set('Content-Type', contentType ?? 'text/plain').send(rawBody)
  }
  if (body !== undefined) return req.send(body as object)
  return req
}

for (const file of readdirSync(wireDir).filter((f) => f.endsWith('.json'))) {
  const fileUrl = new URL(file, wireDir)
  const fixture: WireFixture = JSON.parse(readFileSync(fileUrl, 'utf8'))

  describe(file, () => {
    let server: Awaited<ReturnType<typeof getServer>>
    beforeAll(async () => {
      server = await getServer(fixture.companionEnv)
    })
    afterAll(() => {
      if (update)
        writeFileSync(fileUrl, `${JSON.stringify(fixture, null, 2)}\n`)
    })

    test.each(fixture.cases)('$name', async (c) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(fixture.now) })
      vi.spyOn(S3Client.prototype, 'send').mockImplementation(
        fakeS3(c.s3) as never,
      )
      try {
        const res = await send(server, c)
        if (!c.response) {
          if (!update) throw new Error('no recorded response, see wire.test.ts')
          c.response = { status: res.status, body: JSON.parse(res.text) }
          return
        }
        expect(res.status).toBe(c.response.status)
        expect(res.headers['content-type']).toBe(
          'application/json; charset=utf-8',
        )
        if (c.varies) {
          const body = JSON.parse(res.text)
          const expected = structuredClone(c.response.body) as Record<
            string,
            Json
          >
          for (const key of c.varies) {
            expect(typeof body[key]).toBe(typeof expected[key])
            body[key] = expected[key]
          }
          // Key order included, so this is as good as byte for byte.
          expect(JSON.stringify(body)).toBe(JSON.stringify(expected))
        } else {
          // Express writes JSON with JSON.stringify, so this is byte for byte.
          expect(res.text).toBe(JSON.stringify(c.response.body))
        }
      } finally {
        vi.restoreAllMocks()
        vi.useRealTimers()
      }
    })
  })
}
