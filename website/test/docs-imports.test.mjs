import assert from 'node:assert/strict'
import { globSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '../..')
// These pages document APIs from older Uppy releases.
const historicalPages = [
  'website/docs/guides/migration-guides.md',
  'website/docs/sources/file-input.mdx',
  'website/docs/user-interfaces/elements/informer.mdx',
  'website/docs/user-interfaces/elements/progress-bar.mdx',
]

test('Uppy imports in current documentation examples resolve to built package files', () => {
  const files = globSync(
    ['website/docs/**/*.{md,mdx}', 'examples/*/README.md'],
    {
      cwd: root,
      exclude: historicalPages,
    },
  )
  const failures = []
  for (const file of files) {
    const markdown = readFileSync(resolve(root, file), 'utf8')
    const fences = /^ *```([^\s`]+)?[^\n]*\n([\s\S]*?)^ *```[ \t]*$/gm
    for (const [, language, code] of markdown.matchAll(fences)) {
      if (
        !/^(js|jsx|javascript|ts|tsx|typescript|vue|svelte|html|css)$/.test(
          language,
        )
      )
        continue
      const imports =
        /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\(\s*)['"](@uppy\/[^'"\s]+)['"]/g
      for (const [, specifier] of code.matchAll(imports)) {
        try {
          const target = new URL(import.meta.resolve(specifier))
          assert.ok(statSync(target).isFile())
        } catch (error) {
          failures.push(
            `${file}: ${specifier} (${error.code ?? error.message})`,
          )
        }
      }
    }
  }
  assert.deepEqual(failures, [])
})
