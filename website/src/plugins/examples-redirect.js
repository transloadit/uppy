const fs = require('node:fs/promises')
const path = require('node:path')

// Docusaurus client redirects don't forward the query when the target has a fragment.
module.exports = function examplesRedirect({ siteConfig }) {
  return {
    name: 'examples-redirect',
    async postBuild({ outDir }) {
      const dir = path.join(outDir, 'examples', 'dashboard')
      const canonical = new URL('/examples/', siteConfig.url).href
      const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="robots" content="noindex">
    <title>Redirecting to Uppy Dashboard example</title>
    <meta http-equiv="refresh" content="0; url=/examples/#dashboard">
    <link rel="canonical" href="${canonical}">
    <script>window.location.replace('/examples/' + window.location.search + '#dashboard')</script>
  </head>
  <body><a href="/examples/#dashboard">/examples/#dashboard</a></body>
</html>
`
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, 'index.html'), html, { flag: 'wx' })
    },
  }
}
