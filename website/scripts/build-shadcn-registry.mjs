import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REGISTRY_SCHEMA = 'https://ui.shadcn.com/schema/registry.json'
const REGISTRY_ITEM_SCHEMA = 'https://ui.shadcn.com/schema/registry-item.json'
const ITEM_NAME_RE = /^[a-z0-9][a-z0-9-]*$/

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
 * Build the flat shadcn/ui registry JSON files from `website/registry/registry.json`.
 *
 * Emits:
 * - `<outputDir>/registry.json` (index without inline file content)
 * - `<outputDir>/<item.name>.json` (per-item JSON with inlined source content)
 */
export function buildRegistry({
  registryDir = path.join(defaultWebsiteDir, 'registry'),
  outputDir = path.join(defaultWebsiteDir, 'static', 'r'),
} = {}) {
  const manifestPath = path.join(registryDir, 'registry.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))

  if (manifest.$schema !== REGISTRY_SCHEMA) {
    throw new Error(
      `Expected registry.json $schema to be ${REGISTRY_SCHEMA}, got ${manifest.$schema}`,
    )
  }
  if (typeof manifest.name !== 'string' || !manifest.name) {
    throw new Error('registry.json must define a non-empty string "name"')
  }
  if (typeof manifest.homepage !== 'string' || !manifest.homepage) {
    throw new Error('registry.json must define a non-empty string "homepage"')
  }
  if (!Array.isArray(manifest.items) || manifest.items.length === 0) {
    throw new Error('registry.json must define a non-empty "items" array')
  }

  const seenNames = new Set()
  const builtItems = []
  const indexItems = []

  for (const item of manifest.items) {
    if (
      typeof item.name !== 'string' ||
      !ITEM_NAME_RE.test(item.name) ||
      item.name === 'registry'
    ) {
      throw new Error(`Invalid registry item name: ${String(item.name)}`)
    }
    if (seenNames.has(item.name)) {
      throw new Error(`Duplicate registry item name: ${item.name}`)
    }
    seenNames.add(item.name)

    if (!Array.isArray(item.files) || item.files.length === 0) {
      throw new Error(
        `Registry item "${item.name}" must define at least one file`,
      )
    }

    const indexFiles = []
    const builtFiles = []

    for (const file of item.files) {
      if ('content' in file) {
        throw new Error(
          `Source registry.json file "${file.path}" must not contain inline content`,
        )
      }
      if (typeof file.path !== 'string' || path.isAbsolute(file.path)) {
        throw new Error(
          `Registry item "${item.name}" has invalid file path: ${String(file.path)}`,
        )
      }
      if (typeof file.type !== 'string' || file.type.length === 0) {
        throw new Error(
          `Registry item "${item.name}" file "${file.path}" must define a non-empty "type"`,
        )
      }

      const sourcePath = path.resolve(registryDir, file.path)
      if (!sourcePath.startsWith(`${path.resolve(registryDir)}${path.sep}`)) {
        throw new Error(
          `Registry item "${item.name}" escapes registryDir: ${file.path}`,
        )
      }
      if (!fs.existsSync(sourcePath)) {
        throw new Error(
          `Source file for "${item.name}" does not exist: ${sourcePath}`,
        )
      }

      const content = fs.readFileSync(sourcePath, 'utf8')
      const { path: filePath, type, target } = file
      const baseEntry = {
        path: filePath,
        type,
        ...(target ? { target } : {}),
      }

      indexFiles.push(baseEntry)
      builtFiles.push({
        ...baseEntry,
        content,
      })
    }

    indexItems.push({
      ...item,
      files: indexFiles,
    })

    builtItems.push({
      $schema: REGISTRY_ITEM_SCHEMA,
      ...item,
      files: builtFiles,
    })
  }

  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })

  const indexPayload = {
    $schema: REGISTRY_SCHEMA,
    name: manifest.name,
    homepage: manifest.homepage,
    items: indexItems,
  }

  fs.writeFileSync(
    path.join(outputDir, 'registry.json'),
    `${JSON.stringify(indexPayload, null, 2)}\n`,
    'utf8',
  )

  for (const item of builtItems) {
    fs.writeFileSync(
      path.join(outputDir, `${item.name}.json`),
      `${JSON.stringify(item, null, 2)}\n`,
      'utf8',
    )
  }

  return {
    outputDir,
    itemNames: builtItems.map((item) => item.name),
  }
}

if (isDirectEntrypoint(import.meta.url)) {
  const result = buildRegistry()
  console.log(
    `Built shadcn registry (${result.itemNames.join(', ')}) -> ${result.outputDir}`,
  )
}
