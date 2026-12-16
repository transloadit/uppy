import type { CompanionInitOptions } from '../schemas/companion.js'

import emitter from './emitter/index.js'
import { jsonStringify } from './helpers/utils.js'
import * as logger from './logger.js'
import * as redis from './redis.js'

const expirySeconds = 60
const commandTimeoutMs = 5000
const pending = new Map<string, { data: object; timer: NodeJS.Timeout }>()

/**
 * Give up on a command that carries a login result after five seconds, also
 * when Redis is unreachable and the command waits in ioredis' offline queue,
 * so the login fails instead of holding the callback request open. The command
 * itself is not cancelled and may still run later.
 */
async function bounded<T>(run: () => T | Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('OAuth Redis command timed out')),
      commandTimeoutMs,
    )
    // Don't hold up shutdown.
    timer.unref()
  })
  try {
    return await Promise.race([run(), timedOut])
  } finally {
    clearTimeout(timer)
  }
}

function storageKey(token: string, options: CompanionInitOptions) {
  const prefix = options.redisPubSubScope ? `${options.redisPubSubScope}:` : ''
  return `${prefix}companion:auth-callback:${token}`
}

/**
 * Deliver a login result to the socket waiting on `token`, and retain it for a
 * socket that subscribes late. With `keepPending`, a result still waiting to be
 * taken is kept, so a later failure cannot replace a successful login.
 * Rejects, after logging, when the result cannot be retained or published.
 */
export async function publishAuthCallback(
  token: string,
  data: object,
  options: CompanionInitOptions,
  { keepPending = false }: { keepPending?: boolean } = {},
): Promise<void> {
  const key = storageKey(token, options)
  const storage = redis.client()
  // Do not leave a result behind a failure page. With keepPending, the stored
  // result may be an earlier successful one, so leave it; a leftover error
  // result is harmless.
  const discard = () => {
    if (keepPending) return
    if (storage) {
      // Queued after the SET on the same connection, so it normally runs after
      // it, also when both are resent after a reconnect. Best effort: if it is
      // lost, the result expires on its own.
      storage.del(key).catch(() => {})
    } else {
      clearTimeout(pending.get(key)?.timer)
      pending.delete(key)
    }
  }
  try {
    // When keepPending stores nothing, the result already stored stays, and
    // sockets, told to take it from storage, get that earlier result.
    if (storage) {
      const value = jsonStringify(data)
      await bounded(() =>
        keepPending
          ? storage.set(key, value, 'EX', expirySeconds, 'NX')
          : storage.set(key, value, 'EX', expirySeconds),
      )
    } else if (!keepPending || !pending.has(key)) {
      clearTimeout(pending.get(key)?.timer)
      const timer = setTimeout(() => pending.delete(key), expirySeconds * 1000)
      timer.unref()
      pending.set(key, { data, timer })
    }
  } catch {
    // A SET that timed out here can still land later.
    discard()
    // Redis errors include SET arguments, so never log the error or token.
    logger.error('OAuth retention failed', 'auth.callback.retain.error')
    throw new Error('OAuth callback retention failed')
  }

  // Keep the first argument compatible with older socket workers. The second
  // marks retained results so new workers consume storage instead of replaying
  // the publication after another socket already consumed it.
  try {
    await bounded(() => emitter().emit(token, data, true))
  } catch {
    discard()
    // Keep command arguments out of the request error handler and response.
    logger.error('OAuth publication failed', 'auth.callback.publish.error')
    throw new Error('OAuth callback publication failed')
  }
}

export async function takeAuthCallback(
  token: string,
  options: CompanionInitOptions,
): Promise<unknown> {
  const key = storageKey(token, options)
  const storage = redis.client()
  if (storage) {
    // MULTI makes reading and deleting atomic, including on Redis before GETDEL.
    const results = await bounded(() =>
      storage.multi().get(key).del(key).exec(),
    )
    const [error, data] = results?.[0] ?? []
    if (error) throw error
    return typeof data === 'string' ? JSON.parse(data) : undefined
  }

  const result = pending.get(key)
  if (!result) return undefined
  pending.delete(key)
  clearTimeout(result.timer)
  return result.data
}
