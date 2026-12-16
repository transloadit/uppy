import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REGISTRY_SCHEMA = 'https://ui.shadcn.com/schema/registry.json'
const REGISTRY_ITEM_SCHEMA = 'https://ui.shadcn.com/schema/registry-item.json'
const SAFE_COMPONENT_PATH_RE = /^components\/[a-z0-9][a-z0-9-]*\.tsx$/

const BANNED_PATTERNS = [
  {
    label: 'removed @uppy/aws-s3-multipart package',
    re: /@uppy\/aws-s3-multipart/,
  },
  { label: 'unexported dist/ CSS path', re: /@uppy\/[a-z0-9-]+\/dist\/style/ },
  {
    label: 'deprecated companionUrl on AwsS3',
    re: /AwsS3[\s\S]{0,400}companionUrl/,
  },
  {
    label: 'deprecated requestChecksumCalculation workaround',
    re: /requestChecksumCalculation/,
  },
]

const defaultWebsiteDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)

function isDirectEntrypoint(metaUrl) {
  if (!process.argv[1]) return false
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(metaUrl))
    )
  } catch {
    return false
  }
}

/**
 * Verify built shadcn registry artifacts in `<buildDir>/r/` without regenerating them.
 */
export function verifyBuiltRegistry({
  registryDir = path.join(defaultWebsiteDir, 'registry'),
  buildDir = path.join(defaultWebsiteDir, 'build'),
  repoRoot = path.resolve(defaultWebsiteDir, '..'),
} = {}) {
  const sourceManifest = JSON.parse(
    fs.readFileSync(path.join(registryDir, 'registry.json'), 'utf8'),
  )
  const rDir = path.join(buildDir, 'r')
  assert.ok(
    fs.existsSync(rDir),
    `Built registry directory does not exist: ${rDir}`,
  )

  const expectedFiles = [
    'registry.json',
    ...sourceManifest.items.map((item) => `${item.name}.json`),
  ].sort()

  const actualFiles = fs.readdirSync(rDir).sort()

  assert.deepEqual(
    actualFiles,
    expectedFiles,
    'Built /r/ directory must contain exact registry.json + item JSON files with no stale leftovers',
  )

  const builtIndex = JSON.parse(
    fs.readFileSync(path.join(rDir, 'registry.json'), 'utf8'),
  )
  assert.equal(builtIndex.$schema, REGISTRY_SCHEMA)
  assert.equal(builtIndex.name, 'uppy')
  assert.equal(builtIndex.homepage, 'https://uppy.io')
  assert.deepEqual(
    builtIndex,
    sourceManifest,
    'Built registry.json index must match source website/registry/registry.json',
  )

  const itemNames = new Set(sourceManifest.items.map((item) => item.name))
  const workspaceUppyPackages = new Set(
    fs
      .readdirSync(path.join(repoRoot, 'packages', '@uppy'))
      .map((dir) => `@uppy/${dir}`),
  )

  for (const sourceItem of sourceManifest.items) {
    assert.ok(
      sourceItem.title,
      `Index item "${sourceItem.name}" must have a title`,
    )
    assert.ok(
      sourceItem.description,
      `Index item "${sourceItem.name}" must have a description`,
    )
    assert.ok(
      Array.isArray(sourceItem.files) && sourceItem.files.length > 0,
      `Index item "${sourceItem.name}" must declare files`,
    )

    for (const file of sourceItem.files) {
      assert.equal(
        'content' in file,
        false,
        `Index item "${sourceItem.name}" file "${file.path}" must NOT include inline content`,
      )
    }

    const builtItem = JSON.parse(
      fs.readFileSync(path.join(rDir, `${sourceItem.name}.json`), 'utf8'),
    )
    assert.equal(builtItem.$schema, REGISTRY_ITEM_SCHEMA)

    const {
      $schema: _ignoredSchema,
      files: builtFiles,
      ...builtRest
    } = builtItem
    const { files: sourceFiles, ...sourceRest } = sourceItem
    assert.deepEqual(
      builtRest,
      sourceRest,
      `Built "${sourceItem.name}.json" metadata differs from source manifest`,
    )

    const strippedBuiltFiles = builtFiles.map(
      ({ content: _content, ...rest }) => rest,
    )
    assert.deepEqual(
      strippedBuiltFiles,
      sourceFiles,
      `Built "${sourceItem.name}.json" file entries differ from source manifest`,
    )

    for (const dep of builtItem.dependencies ?? []) {
      const pkgName = dep.startsWith('@')
        ? `@${dep.slice(1).split('@')[0]}`
        : dep.split('@')[0]
      if (pkgName.startsWith('@uppy/')) {
        assert.ok(
          workspaceUppyPackages.has(pkgName),
          `Item "${sourceItem.name}" references unknown Uppy package: ${pkgName}`,
        )
      }
    }

    for (const regDep of builtItem.registryDependencies ?? []) {
      if (regDep.startsWith('https://uppy.io/r/')) {
        const match = /^https:\/\/uppy\.io\/r\/([a-z0-9-]+)\.json$/.exec(regDep)
        assert.ok(
          match && itemNames.has(match[1]),
          `Item "${sourceItem.name}" references unknown Uppy registry URL: ${regDep}`,
        )
      } else if (regDep.startsWith('@uppy/')) {
        const refName = regDep.slice('@uppy/'.length)
        assert.ok(
          itemNames.has(refName),
          `Item "${sourceItem.name}" references unknown @uppy item: ${regDep}`,
        )
      } else {
        assert.ok(
          !/^https?:\/\//.test(regDep),
          `Item "${sourceItem.name}" must not depend on external URLs: ${regDep}`,
        )
      }
    }

    for (const file of builtFiles) {
      assert.equal(
        file.type,
        'registry:component',
        `Item "${sourceItem.name}" file "${file.path}" must use registry:component so shadcn rewrites imports`,
      )
      assert.match(
        file.path,
        SAFE_COMPONENT_PATH_RE,
        `Item "${sourceItem.name}" file "${file.path}" must use a flat components/<name>.tsx path`,
      )
      assert.equal(
        'target' in file,
        false,
        `Item "${sourceItem.name}" file "${file.path}" should omit target so older and newer shadcn CLIs resolve aliases.components`,
      )

      const sourceContent = fs.readFileSync(
        path.resolve(registryDir, file.path),
        'utf8',
      )
      assert.equal(
        file.content,
        sourceContent,
        `Built "${sourceItem.name}.json" content for "${file.path}" is out of sync with source`,
      )
      assert.ok(
        file.content.startsWith("'use client'\n"),
        `Client component "${file.path}" must start with 'use client'`,
      )

      for (const { label, re } of BANNED_PATTERNS) {
        assert.doesNotMatch(
          file.content,
          re,
          `Item "${sourceItem.name}" contains ${label}`,
        )
      }
    }
  }

  const sitemapPath = path.join(buildDir, 'sitemap.xml')
  if (fs.existsSync(sitemapPath)) {
    const sitemap = fs.readFileSync(sitemapPath, 'utf8')
    assert.doesNotMatch(
      sitemap,
      /\/r\/[^<]+\.json/,
      'sitemap.xml must not include /r/*.json registry files',
    )
  }

  return {
    itemCount: builtIndex.items.length,
    itemNames: builtIndex.items.map((item) => item.name),
  }
}

if (isDirectEntrypoint(import.meta.url)) {
  const result = verifyBuiltRegistry()
  console.log(`Verified built shadcn registry (${result.itemNames.join(', ')})`)
}
