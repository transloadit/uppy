import { describe, expect, it, vi } from 'vitest'

import delay from '../../lib/utils/delay.js'
import { RateLimitedQueue } from '../../lib/utils/RateLimitedQueue.js'

function resumeWithGuard(queue: RateLimitedQueue, maxTasks: number) {
  const schedule = globalThis.queueMicrotask.bind(globalThis)
  using tasks = vi
    .spyOn(globalThis, 'queueMicrotask')
    .mockImplementation((callback) => {
      if (tasks.mock.calls.length > maxTasks) {
        throw new Error('resume() scheduled too many microtasks')
      }
      schedule(callback)
    })
  queue.resume()
}

describe('RateLimitedQueue', () => {
  let pending = 0
  async function fn() {
    pending++
    await delay(15)
    pending--
  }

  it('should run at most N promises at the same time', async () => {
    const queue = new RateLimitedQueue(4)
    const fn2 = queue.wrapPromiseFunction(fn)

    const result = Promise.all([
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
    ])

    expect(pending).toBe(4)

    await delay(10)
    expect(pending).toBe(4)

    await result
    expect(pending).toBe(0)
  })

  it('should accept Infinity as limit', async () => {
    const queue = new RateLimitedQueue(Infinity)
    const fn2 = queue.wrapPromiseFunction(fn)

    const result = Promise.all([
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
    ])

    expect(pending).toBe(10)

    await result

    expect(pending).toBe(0)
  })

  describe.each([0, undefined, Infinity])('with limit %s', (limit) => {
    it('resumes an empty queue', () => {
      const queue = new RateLimitedQueue(limit)
      queue.pause()
      resumeWithGuard(queue, 0)
      expect(queue.isPaused).toBe(false)
    })

    it('starts all queued requests on resume', async () => {
      const queue = new RateLimitedQueue(limit)
      const start = vi.fn(() => () => {})
      queue.pause()
      queue.run(start)
      queue.run(start)
      resumeWithGuard(queue, 2)
      expect(start).not.toHaveBeenCalled()
      await Promise.resolve()
      expect(start).toHaveBeenCalledTimes(2)
    })
  })

  it('counts active requests towards the limit on resume', async () => {
    const queue = new RateLimitedQueue(2)
    const start = vi.fn(() => () => {})
    const active = queue.run(start)
    queue.pause()
    queue.run(start)
    queue.run(start)
    queue.resume()
    await Promise.resolve()
    expect(start).toHaveBeenCalledTimes(2)
    active.done()
    await Promise.resolve()
    expect(start).toHaveBeenCalledTimes(3)
  })

  it('should accept non-promise function in wrapPromiseFunction()', () => {
    const queue = new RateLimitedQueue(1)
    function syncFn() {
      return 1
    }
    const fn2 = queue.wrapPromiseFunction(syncFn)

    return Promise.all([
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
      fn2(),
    ])
  })
})
