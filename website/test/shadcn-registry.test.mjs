import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildRegistry } from '../scripts/build-shadcn-registry.mjs'
import { verifyBuiltRegistry } from '../scripts/verify-shadcn-registry.mjs'

const websiteDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)
const buildDir = path.join(websiteDir, 'build')

describe('shadcn registry builder and verifier', () => {
  test('builds valid flat registry.json and per-item JSONs into an isolated dir', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uppy-shadcn-test-'))
    try {
      const outputDir = path.join(tempRoot, 'r')
      fs.mkdirSync(outputDir, { recursive: true })
      fs.writeFileSync(path.join(outputDir, 'stale.json'), '{}', 'utf8')
      fs.writeFileSync(path.join(outputDir, 'stray.txt'), 'nope', 'utf8')

      const built = buildRegistry({ outputDir })
      assert.deepEqual(built.itemNames, [
        'dropzone',
        's3-uploader',
        'tus-uploader',
      ])
      assert.equal(fs.existsSync(path.join(outputDir, 'stale.json')), false)
      assert.equal(fs.existsSync(path.join(outputDir, 'stray.txt')), false)

      const verified = verifyBuiltRegistry({ buildDir: tempRoot })
      assert.equal(verified.itemCount, 3)
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  test('verifier rejects tampered dependencies, paths, targets, and content', () => {
    const mutateAndAssertFails = (mutateFn, label) => {
      const tempRoot = fs.mkdtempSync(
        path.join(os.tmpdir(), 'uppy-shadcn-neg-'),
      )
      try {
        buildRegistry({ outputDir: path.join(tempRoot, 'r') })
        mutateFn(path.join(tempRoot, 'r'))
        assert.throws(
          () => verifyBuiltRegistry({ buildDir: tempRoot }),
          `Expected verifyBuiltRegistry to reject: ${label}`,
        )
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }

    mutateAndAssertFails((rDir) => {
      const p = path.join(rDir, 's3-uploader.json')
      const item = JSON.parse(fs.readFileSync(p, 'utf8'))
      item.dependencies = []
      fs.writeFileSync(p, JSON.stringify(item))
    }, 'removed S3 dependencies')

    mutateAndAssertFails((rDir) => {
      const p = path.join(rDir, 's3-uploader.json')
      const item = JSON.parse(fs.readFileSync(p, 'utf8'))
      item.dependencies = ['@uppy/typo']
      fs.writeFileSync(p, JSON.stringify(item))
    }, 'unknown @uppy package')

    mutateAndAssertFails((rDir) => {
      const p = path.join(rDir, 's3-uploader.json')
      const item = JSON.parse(fs.readFileSync(p, 'utf8'))
      item.files[0].target = '@components/../evil.tsx'
      fs.writeFileSync(p, JSON.stringify(item))
    }, 'unexpected target override')

    mutateAndAssertFails((rDir) => {
      const p = path.join(rDir, 'dropzone.json')
      const item = JSON.parse(fs.readFileSync(p, 'utf8'))
      item.files[0].content = `${item.files[0].content}\n// drift\n`
      fs.writeFileSync(p, JSON.stringify(item))
    }, 'drifted file content')

    mutateAndAssertFails((rDir) => {
      fs.writeFileSync(path.join(rDir, 'stray.txt'), 'unexpected')
    }, 'unexpected non-JSON file in /r/')
  })
})

describe('built shadcn registry artifacts', {
  skip: !fs.existsSync(buildDir) && 'run `yarn build` first',
}, () => {
  test('website/build/r contains verified, up-to-date shadcn registry JSONs', () => {
    const verified = verifyBuiltRegistry({ buildDir })
    assert.deepEqual(verified.itemNames, [
      'dropzone',
      's3-uploader',
      'tus-uploader',
    ])
  })
})
