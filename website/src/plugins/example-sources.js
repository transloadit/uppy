const fs = require('node:fs/promises')
const path = require('node:path')
const examples = require('../examples.json')

// Reads the headless example entry files at build time so pages can render
// syntax-highlighted source tabs with SSR and zero iframes or build scripts.
module.exports = function exampleSources(context) {
  const entries = examples.headless.filter((entry) => entry.entry)
  const resolveEntry = ({ directory, entry }) =>
    path.resolve(context.siteDir, '..', 'examples', directory, entry)

  return {
    name: 'example-sources',

    getPathsToWatch() {
      return entries.map(resolveEntry)
    },

    async loadContent() {
      const sources = {}
      for (const item of entries) {
        sources[item.directory] = await fs.readFile(resolveEntry(item), 'utf8')
      }
      return sources
    },

    contentLoaded({ content, actions }) {
      actions.setGlobalData(content)
    },
  }
}
