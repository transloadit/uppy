import type { UploadStatus } from '../src/types.js'

import Core from '@uppy/core'
import { describe, expect, it } from 'vitest'

import { createUppyEventAdapter } from '../src/uppyEventAdapter.js'

function setup({ emitSuccess = true } = {}) {
  const core = new Core()
  const failing = new Set<string>()
  const holding = new Set<string>()
  const held = new Map<string, () => void>()
  core.addUploader(async (fileIDs) => {
    await Promise.all(
      fileIDs
        .filter((id) => holding.has(id))
        .map((id) => new Promise<void>((resolve) => held.set(id, resolve))),
    )
    for (const id of fileIDs) {
      const file = core.getFile(id)
      if (!file) continue
      if (failing.has(id)) {
        core.emit('upload-error', file, new Error('fail'))
      } else if (emitSuccess) {
        core.emit('upload-success', file, {
          status: 200,
          body: {},
          uploadURL: 'https://example.com',
        })
      }
    }
  })
  let status: UploadStatus | undefined
  const adapter = createUppyEventAdapter({
    uppy: core,
    onStatusChange: (next) => {
      status = next
    },
    onProgressChange: () => {},
  })
  const add = (name: string) =>
    core.addFile({ name, type: 'text/plain', data: new Blob([name]) })
  return {
    core,
    failing,
    add,
    adapter,
    status: () => status,
    hold: (id: string) => holding.add(id),
    release: (id: string) => {
      holding.delete(id)
      held.get(id)?.()
    },
  }
}

describe('createUppyEventAdapter after a retry (#7003)', () => {
  it('waits for the last upload, then reports complete', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    const b = t.add('b.txt')
    t.failing.add(a)
    t.failing.add(b)
    await core.upload()
    t.failing.clear()

    t.hold(b)
    const retryB = core.retryUpload(b)
    await core.retryUpload(a)
    expect(t.status()).toBe('uploading')
    t.release(b)
    await retryB
    expect(t.status()).toBe('complete')
    t.adapter.cleanup()
  })

  it('resets to init when a complete listener cleared the files', async () => {
    const t = setup()
    using core = t.core
    t.adapter.cleanup()
    // Registered before the adapter, so it runs first.
    core.on('complete', () => core.clear())
    let status: UploadStatus | undefined
    const adapter = createUppyEventAdapter({
      uppy: core,
      onStatusChange: (next) => {
        status = next
      },
      onProgressChange: () => {},
    })
    t.add('a.txt')

    await core.upload()
    expect(status).toBe('init')
    adapter.cleanup()
  })

  it('reports ready while an added file is still waiting to upload', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    t.failing.add(a)
    await core.upload()
    t.failing.clear()
    t.add('b.txt')

    await core.retryUpload(a)
    expect(t.status()).toBe('ready')
    t.adapter.cleanup()
  })

  it('settles when the last running retry is removed', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    const b = t.add('b.txt')
    t.failing.add(a)
    t.failing.add(b)
    await core.upload()
    t.failing.clear()

    t.hold(b)
    const retryA = core.retryUpload(a)
    const retryB = core.retryUpload(b)
    await retryA
    // b's retry is still running, so a's completion alone changes nothing.
    expect(t.status()).toBe('uploading')
    core.removeFile(b)
    t.release(b)
    await retryB
    expect(t.status()).toBe('complete')
    t.adapter.cleanup()
  })

  it('reports complete after an uploader that resolves without upload-success', async () => {
    const t = setup({ emitSuccess: false })
    using core = t.core
    t.add('a.txt')

    await core.upload()
    expect(t.status()).toBe('complete')
    t.adapter.cleanup()
  })

  it('reports error when the last running retry rejects', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    const b = t.add('b.txt')
    t.failing.add(a)
    t.failing.add(b)
    await core.upload()
    t.failing.clear()

    core.addPostProcessor((fileIDs) =>
      fileIDs.includes(b)
        ? Promise.reject(new Error('step failed'))
        : undefined,
    )
    t.hold(b)
    const retryB = core.retryUpload(b)
    await core.retryUpload(a)
    expect(t.status()).toBe('uploading')
    t.release(b)
    await expect(retryB).rejects.toThrow('step failed')
    expect(t.status()).toBe('error')
    t.adapter.cleanup()
  })
})

describe('createUppyEventAdapter with failed files', () => {
  it('reports error when an upload leaves a failed file next to an uploaded one', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    t.add('b.txt')
    t.failing.add(a)

    await core.upload()
    expect(t.status()).toBe('error')
    t.adapter.cleanup()
  })

  it('starts in error for a failed file next to an uploaded one', async () => {
    const t = setup()
    using core = t.core
    const a = t.add('a.txt')
    t.add('b.txt')
    t.failing.add(a)
    await core.upload()
    t.adapter.cleanup()

    let status: UploadStatus | undefined
    const adapter = createUppyEventAdapter({
      uppy: core,
      onStatusChange: (next) => {
        status = next
      },
      onProgressChange: () => {},
    })
    expect(status).toBe('error')
    adapter.cleanup()
  })
})
