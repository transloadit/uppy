import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import agentReadiness from '../src/plugins/agent-readiness.js'
import worker, {
  jsonError,
  markdownError,
  markdownType,
  markdownUrl,
  mergeVary,
  parseAccept,
  prefersJson,
} from '../worker/index.js'

const { absolutizeSiteLinks } = agentReadiness

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const buildDir = path.join(root, 'build')
const skillSource = path.join(root, '..', 'skills', 'uppy', 'SKILL.md')

// Each test pins one failure mode found by review or audit; asserts for the
// same mode are grouped rather than split into micro-tests.

describe('content negotiation', () => {
  test('parseAccept orders by q-value and drops q=0', () => {
    assert.deepEqual(
      parseAccept('text/html;q=0.8, text/markdown;q=0.9, image/png;q=0'),
      ['text/markdown', 'text/html'],
    )
    assert.deepEqual(parseAccept(null), [])
  })

  test('markdown is served exactly when it outranks html', () => {
    assert.equal(markdownType('text/markdown'), 'text/markdown')
    assert.equal(
      markdownType('text/html;q=0.8, text/markdown;q=0.9'),
      'text/markdown',
    )
    // The client gets the media type it asked for, not our favourite label.
    assert.equal(markdownType('text/plain'), 'text/plain')
  })

  // The regression that matters: a browser must never be handed markdown.
  test('browsers, wildcards and Q=0 keep getting html', () => {
    assert.equal(
      markdownType(
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ),
      null,
    )
    assert.equal(markdownType('*/*'), null)
    // RFC 9110: q is case-insensitive, q=0 means explicitly unacceptable.
    assert.equal(markdownType('text/markdown;Q=0, text/html'), null)
    assert.equal(markdownType('application/json'), null)
    assert.equal(prefersJson('application/json'), true)
    assert.equal(
      prefersJson('text/markdown;q=1, application/json;q=0.5'),
      false,
    )
    assert.equal(prefersJson('application/json;q=1, text/markdown;q=0.5'), true)
    assert.equal(prefersJson('text/html,*/*;q=0.8'), false)
  })

  test('markdownUrl maps a page to its twin', () => {
    assert.equal(
      markdownUrl('https://uppy.io/docs/quick-start/'),
      'https://uppy.io/docs/quick-start.md',
    )
    assert.equal(
      markdownUrl('https://uppy.io/docs/companion'),
      'https://uppy.io/docs/companion.md',
    )
  })

  test('mergeVary appends without clobbering or duplicating', () => {
    const h = new Headers({ vary: 'Origin' })
    mergeVary(h, 'Accept', 'Accept-Encoding')
    assert.equal(h.get('vary'), 'Origin, Accept, Accept-Encoding')
    const dup = new Headers({ vary: 'accept-encoding' })
    mergeVary(dup, 'Accept', 'Accept-Encoding')
    assert.equal(dup.get('vary'), 'Accept-Encoding, Accept')
  })
})

describe('error responses', () => {
  test('a JSON 404 carries code, message, hint and Vary: Accept', async () => {
    const res = jsonError(404, 'https://uppy.io/nope')
    assert.equal(res.status, 404)
    assert.equal(
      res.headers.get('content-type'),
      'application/json; charset=utf-8',
    )
    assert.equal(res.headers.get('vary'), 'Accept, Accept-Encoding')
    const { error } = await res.json()
    assert.equal(error.code, 'not_found')
    assert.match(error.message, /\/nope/)
    assert.match(error.resolution, /llms\.txt/)
  })

  test('resolutions are status-specific and unmapped statuses still work', async () => {
    const gone = (await jsonError(410, 'https://uppy.io/x').json()).error
    assert.match(gone.resolution, /permanently removed/)
    assert.ok(!/retry/i.test(gone.resolution))
    const forbidden = (await jsonError(403, 'https://uppy.io/x').json()).error
    assert.match(forbidden.resolution, /will not succeed/)
    const other = (await jsonError(503, 'https://uppy.io/x').json()).error
    assert.equal(other.code, 'http_error')
  })

  test('load-bearing origin headers survive the body swap', () => {
    const origin = new Response(null, {
      status: 429,
      headers: { 'retry-after': '30', vary: 'Origin' },
    })
    const res = jsonError(429, 'https://uppy.io/x', origin)
    assert.equal(res.headers.get('retry-after'), '30')
    assert.match(res.headers.get('vary'), /Accept/)
  })

  test('a markdown 404 is markdown, with recovery links', async () => {
    const res = markdownError(404, 'text/markdown')
    assert.equal(res.status, 404)
    assert.match(res.headers.get('content-type'), /text\/markdown/)
    assert.match(await res.text(), /llms\.txt/)
  })
})

describe('absolutizeSiteLinks', () => {
  const site = 'https://uppy.io'

  test('rewrites inline, reference, multiline, and bare-root links outside code', () => {
    const input = [
      'See [Quick start](/docs/quick-start) and [Home](/).',
      'Skip [external](https://example.com), [proto](//cdn.example.com/a), and [hash](#top).',
      '',
      '[`@uppy/tus`]: /docs/tus',
      '[wrapped]:\n  /docs/aws-s3',
      '[root]: /',
    ].join('\n')
    const output = absolutizeSiteLinks(input, site)
    assert.ok(
      output.includes('[Quick start](https://uppy.io/docs/quick-start)'),
    )
    assert.ok(output.includes('[Home](https://uppy.io/)'))
    assert.ok(output.includes('[external](https://example.com)'))
    assert.ok(output.includes('[proto](//cdn.example.com/a)'))
    assert.ok(output.includes('[hash](#top)'))
    assert.ok(output.includes('[`@uppy/tus`]: https://uppy.io/docs/tus'))
    assert.ok(output.includes('[wrapped]:\n  https://uppy.io/docs/aws-s3'))
    assert.ok(output.includes('[root]: https://uppy.io/'))
  })

  test('preserves tilde, 4-backtick, list-contained, indented, and inline code', () => {
    const input = [
      '~~~md',
      '[inside tilde](/docs/tilde)',
      '~~~',
      '````md',
      '```js',
      '[inside nested](/docs/nested)',
      '```',
      '````',
      '- ```md',
      '  [inside list fence](/docs/list-fence)',
      '  ```',
      '',
      'Paragraph before indented code block.',
      '',
      '    [indented code](/docs/indented)',
      '',
      'Use `` `[inline](/docs/code)` `` and then [outside](/docs/real).',
      'Also `multiline\n[ref]: /docs/multi\nend` stays intact.',
      'And [![logo](/img/logo.svg)](/docs/quick-start) rewrites both.',
      '| [table link](/docs/tus) |',
    ].join('\n')
    const output = absolutizeSiteLinks(input, site)
    assert.ok(output.includes('[inside tilde](/docs/tilde)'))
    assert.ok(output.includes('[inside nested](/docs/nested)'))
    assert.ok(output.includes('[inside list fence](/docs/list-fence)'))
    assert.ok(output.includes('    [indented code](/docs/indented)'))
    assert.ok(output.includes('`` `[inline](/docs/code)` ``'))
    assert.ok(output.includes('[outside](https://uppy.io/docs/real)'))
    assert.ok(output.includes('`multiline\n[ref]: /docs/multi\nend`'))
    assert.ok(
      output.includes(
        '[![logo](https://uppy.io/img/logo.svg)](https://uppy.io/docs/quick-start)',
      ),
    )
    assert.ok(output.includes('| [table link](https://uppy.io/docs/tus) |'))
  })
})

// These assert on real build output. They are the check that the Docusaurus
// plugin actually ran, so they only make sense once `yarn build` has.
describe('build output', {
  skip: !fs.existsSync(buildDir) && 'run `yarn build` first',
}, () => {
  const read = (p) => fs.readFileSync(path.join(buildDir, p), 'utf8')
  const twins = () =>
    fs
      .readdirSync(path.join(buildDir, 'docs'), { recursive: true })
      .filter((f) => typeof f === 'string' && f.endsWith('.md'))

  test('the Dashboard redirect keeps the current origin and query before the fragment', () => {
    const redirect = read('examples/dashboard/index.html')
    assert.ok(redirect.includes('<meta name="robots" content="noindex">'))
    assert.ok(
      redirect.includes(
        '<meta http-equiv="refresh" content="0; url=/examples/#dashboard">',
      ),
    )
    assert.ok(
      redirect.includes(
        '<link rel="canonical" href="https://uppy.io/examples/">',
      ),
    )
    assert.ok(
      redirect.includes(
        "window.location.replace('/examples/' + window.location.search + '#dashboard')",
      ),
    )
    assert.ok(redirect.includes('<a href="/examples/#dashboard">'))
    assert.match(read('examples/index.html'), /id="dashboard"/)
    assert.ok(
      read('sitemap.xml').includes('<loc>https://uppy.io/examples/</loc>'),
    )
    assert.doesNotMatch(read('sitemap.xml'), /\/examples\/dashboard/)
    assert.doesNotMatch(read('llms.txt'), /\/examples\/dashboard/)
  })

  test('robots.txt points at the sitemap', () => {
    assert.match(
      read('robots.txt'),
      /^Sitemap: https:\/\/uppy\.io\/sitemap\.xml$/m,
    )
  })

  test('llms.txt follows llmstxt.org and links only to built twins', () => {
    const llms = read('llms.txt')
    assert.match(llms, /^# Uppy\n/)
    assert.match(llms, /^> .+/m) // summary blockquote
    assert.match(llms, /^## Documentation$/m)
    assert.match(llms, /\(https:\/\/uppy\.io\/openapi\.json\)/)
    assert.doesNotMatch(llms, /\[[^\]]+\]\[[^\]]*\]/)
    assert.doesNotMatch(llms, /<https?:\/\//)
    assert.match(
      llms,
      /- \[Uppy documentation\]\(https:\/\/uppy\.io\/docs\.md\): Install Uppy, choose an uploader, add UI plugins, integrate frameworks, and configure Companion for remote sources\./,
    )
    assert.doesNotMatch(llms, /Uppy documentation.*application needs:/)
    const links = [
      ...llms.matchAll(/\(https:\/\/uppy\.io(\/docs\S*?\.md)\)/g),
    ].map(([, route]) => route)
    assert.ok(links.length > 40, `expected many doc links, got ${links.length}`)
    for (const route of links) {
      assert.ok(
        fs.existsSync(path.join(buildDir, route.replace(/^\//, ''))),
        `llms.txt links to ${route} but no such file was built`,
      )
    }
  })

  test('llms.txt leads with common tasks that all resolve', () => {
    const llms = read('llms.txt')
    const tasks = llms.indexOf('\n## Common tasks\n')
    const docs = llms.indexOf('\n## Documentation\n')
    assert.ok(tasks !== -1, 'llms.txt has no Common tasks section')
    assert.ok(tasks < docs, 'Common tasks must come before Documentation')
    const section = llms.slice(tasks, docs)
    const links = [
      ...section.matchAll(
        /^- \[[^\]]+\]\(https:\/\/uppy\.io(\/\S+?\.md)\): .+$/gm,
      ),
    ].map(([, route]) => route)
    assert.equal(
      links.length,
      section.split('\n').filter((line) => line.startsWith('- ')).length,
      'every Common tasks entry must be a Markdown twin link with a task',
    )
    for (const route of [
      '/docs/guides/nextjs-s3.md',
      '/docs/guides/supabase-storage.md',
      '/docs/guides/vercel-blob.md',
      '/docs/tus.md',
      '/docs/guides/building-your-own-ui-with-uppy.md',
      '/docs/compressor.md',
    ]) {
      assert.ok(links.includes(route), `Common tasks is missing ${route}`)
    }
    for (const route of links) {
      assert.ok(
        fs.existsSync(path.join(buildDir, route.replace(/^\//, ''))),
        `Common tasks links to ${route} but no such file was built`,
      )
    }
  })

  test('llms.txt tells @uppy/aws-s3 apart from @uppy/s3', () => {
    assert.match(
      read('llms.txt'),
      /^`@uppy\/aws-s3` is the uploader for S3 and S3-compatible storage\.\n`@uppy\/s3` \(experimental\) browses, imports, and optionally manages files in a bucket; it is not an uploader\.$/m,
    )
  })

  test('llms.txt lists Agent Skills and keeps Transloadit last', () => {
    const llms = read('llms.txt')
    const optional = llms.slice(llms.indexOf('\n## Optional\n'))
    const lines = optional.split('\n').filter((line) => line.startsWith('- '))
    assert.ok(
      lines.includes(
        '- [Agent Skills](https://uppy.io/.well-known/skills/index.json): Official Uppy Agent Skill for coding agents.',
      ),
    )
    assert.ok(
      lines.includes(
        '- [Agent Skills (v0.2.0)](https://uppy.io/.well-known/agent-skills/index.json): Agent Skills Discovery index with SHA-256 digest.',
      ),
    )
    assert.match(
      lines.at(-1),
      /^- \[Transloadit\]\(https:\/\/transloadit\.com\/\)/,
    )
    assert.match(llms, /`npx -y skills add transloadit\/uppy`/)
  })

  test('Agent Skills are published byte-for-byte with a verified digest', () => {
    const source = fs.readFileSync(skillSource)
    const digest = `sha256:${crypto.createHash('sha256').update(source).digest('hex')}`
    for (const prefix of ['.well-known/skills', '.well-known/agent-skills']) {
      const served = fs.readFileSync(
        path.join(buildDir, prefix, 'uppy', 'SKILL.md'),
      )
      assert.ok(
        served.equals(source),
        `${prefix}/uppy/SKILL.md differs from skills/uppy/SKILL.md`,
      )
    }

    const cli = JSON.parse(read('.well-known/skills/index.json'))
    assert.deepEqual(
      cli.skills.map(({ name }) => name),
      ['uppy'],
    )
    const [cliSkill] = cli.skills
    assert.deepEqual(cliSkill.files, ['SKILL.md'])
    assert.ok(
      cliSkill.description.length > 0 && cliSkill.description.length <= 1024,
    )
    assert.match(source.toString('utf8'), /^---\nname: uppy\n/)

    const rfc = JSON.parse(read('.well-known/agent-skills/index.json'))
    assert.equal(
      rfc.$schema,
      'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    )
    assert.deepEqual(rfc.skills, [
      {
        name: 'uppy',
        type: 'skill-md',
        description: cliSkill.description,
        url: 'https://uppy.io/.well-known/agent-skills/uppy/SKILL.md',
        digest,
      },
    ])
    // The digest covers the bytes behind its own URL.
    const servedPath = new URL(rfc.skills[0].url).pathname.slice(1)
    assert.equal(
      `sha256:${crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(buildDir, servedPath)))
        .digest('hex')}`,
      rfc.skills[0].digest,
    )

    const spec = JSON.parse(read('openapi.json'))
    for (const p of [
      '/.well-known/skills/index.json',
      '/.well-known/agent-skills/index.json',
    ]) {
      assert.deepEqual(
        spec.paths[p]?.get?.tags,
        ['indexes'],
        `spec is missing GET ${p}`,
      )
    }
  })

  test('llms-full.txt inlines the documentation body', () => {
    const full = read('llms-full.txt')
    assert.ok(full.length > 400_000, `expected full docs, got ${full.length}`)
    assert.match(full, /^Source: https:\/\/uppy\.io\/docs\//m)
  })

  test('examples are discoverable without loading the interactive demos', () => {
    const html = read('examples/index.html')
    const markdown = read('examples.md')
    const llms = read('llms.txt')
    const spec = JSON.parse(read('openapi.json'))
    assert.match(html, /<h1[^>]*>Examples<\/h1>/)
    assert.doesNotMatch(html, /<iframe\b/)
    assert.match(markdown, /^# Examples\n/)
    assert.match(llms, /\(https:\/\/uppy\.io\/examples\.md\)/)
    assert.ok(spec.paths['/examples/']?.get)
    assert.ok(spec.paths['/examples.md']?.get)
    const catalog = JSON.parse(
      fs.readFileSync(path.join(root, 'src', 'examples.json'), 'utf8'),
    )
    const entries = [...catalog.headless, ...catalog.more]
    for (const { directory, title, guide } of entries) {
      const source = `${catalog.repository}/${directory}`
      assert.ok(html.includes(`href="${source}"`))
      assert.ok(markdown.includes(`(${source})`))
      assert.ok(llms.includes(`(${source})`))
      if (guide) {
        const route = `${guide.route}.md`
        const link = `[${title}](https://uppy.io${route})`
        assert.ok(markdown.includes(link))
        assert.ok(llms.includes(link))
        assert.match(
          read(route.slice(1)),
          /^```(?:js|jsx|ts|tsx|javascript|typescript|vue|svelte|html)\b/m,
          `${route} should include an upload code example`,
        )
      }
    }
  })

  test('twins are clean markdown: no frontmatter, preamble, or dup title', () => {
    const all = twins()
    assert.ok(all.length > 40, `expected many twins, got ${all.length}`)
    for (const twin of all) {
      const body = read(path.join('docs', twin))
      assert.ok(!body.startsWith('---'), `${twin} leaks frontmatter`)
      assert.ok(
        !/^\s*(import|export)\s/.test(body.split('\n', 1)[0]),
        `${twin} starts with an MDX statement`,
      )
      assert.match(body, /^# ./m, `${twin} has no H1`)
      assert.doesNotMatch(
        body,
        /^ {4}> \*\*Caution:/m,
        `${twin} renders its CDN warning as a code block`,
      )
      assert.doesNotMatch(
        body,
        /\.mdx(?:[?#][^)\s]*)?\)/,
        `${twin} links to an undeployed MDX source`,
      )
    }
    const qs = read('docs/quick-start.md')
    assert.equal((qs.match(/^# Quick start$/gm) ?? []).length, 1)
    assert.match(read('docs.md'), /Choose an uploader/)
  })

  test('no unresolved JSX remains outside code in any twin', () => {
    for (const twin of twins()) {
      const body = read(path.join('docs', twin))
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`\n]*`/g, '')
      const knownTags =
        body.match(
          /<\/?(?:Tabs|TabItem|UppyCdnExample|QuickStartLinks|Link)\b[^>]*>/g,
        ) ?? []
      const selfClosingTags =
        body.match(/<[A-Z][A-Za-z]*(?:\s[^<>]*?)?\/>/g) ?? []
      const jsx = [...knownTags, ...selfClosingTags]
      assert.deepEqual(jsx, [], `${twin} has unresolved JSX: ${jsx}`)
    }
  })

  test('JSX content is recovered, not dropped', () => {
    // Partials (the adversarial review's High finding), tabs, the CDN
    // example, quick-start links -- and code examples must survive.
    assert.match(read('docs/react.md'), /useDropzone/)
    const dropbox = read('docs/dropbox.md')
    assert.match(dropbox, /companionUrl/)
    assert.ok(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting on literal JavaScript source
      dropbox.includes('new RegExp(`^${value}$`)'),
      'partial replacement changed JavaScript replacement tokens',
    )
    assert.equal(
      (dropbox.match(/^## API$/gm) ?? []).length,
      1,
      'partial replacement duplicated the surrounding page',
    )
    const tus = read('docs/tus.md')
    assert.match(tus, /^\s*\*\*NPM\*\*$/m)
    assert.match(
      tus,
      /releases\.transloadit\.com\/uppy\/v\d+\.\d+\.\d+\/uppy\.min\.css/,
    )
    const quickStart = read('docs/quick-start.md')
    assert.match(
      quickStart,
      /- \[I want a full featured, extendable UI\]\(https:\/\/uppy\.io\/docs\/dashboard\)/,
    )
    for (const expected of [
      '- [Next.js](https://uppy.io/docs/nextjs) — For App Router or Pages Router',
      '- [React Router](https://uppy.io/docs/reactrouter) — Formerly known as Remix',
      '- [SvelteKit](https://uppy.io/docs/sveltekit) — The Svelte meta framework',
      '- [React](https://uppy.io/docs/react) — For Single Page Apps',
      '- [Vue](https://uppy.io/docs/vue)',
      '- [Svelte](https://uppy.io/docs/svelte)',
      '- [Angular](https://uppy.io/docs/angular)',
    ]) {
      assert.ok(
        quickStart.includes(expected),
        `quick-start.md is missing framework link: ${expected}`,
      )
    }
    const react = read('docs/react.md')
    assert.match(react, /A rendered component is omitted from the Markdown/)
    assert.ok(react.includes('`<Dashboard />`'), 'inline code span mangled')
    assert.match(
      read('docs/angular.md'),
      /^```typescript\b[^`]*?^import \{ DashboardComponent \} from '@uppy\/angular'/m,
    )
    assert.match(
      read('docs/google-drive-picker.md'),
      /\[Google Photos Picker\]\(https:\/\/uppy\.io\/docs\/google-photos-picker\.md\)/,
    )
  })

  test('every twin opens with an llms.txt directive and uses absolute links', () => {
    const allTwins = [
      'docs.md',
      'examples.md',
      ...twins().map((twin) => path.join('docs', twin)),
    ]
    for (const twin of allTwins) {
      const body = read(twin)
      assert.match(
        body,
        /^# [^\n]+\n\n> For the complete documentation index, see \[llms\.txt\]\(https:\/\/uppy\.io\/llms\.txt\)\.\n/,
        `${twin} must open with an H1 followed by the llms.txt directive`,
      )
      assert.equal(
        absolutizeSiteLinks(body, 'https://uppy.io'),
        body,
        `${twin} still contains a relative Markdown link`,
      )
    }
    const full = read('llms-full.txt')
    assert.equal(
      absolutizeSiteLinks(full, 'https://uppy.io'),
      full,
      'llms-full.txt still contains a relative Markdown link',
    )
  })

  test('HTML pages expose a visually-hidden llms.txt directive before #__docusaurus', () => {
    for (const page of ['index.html', 'docs/quick-start/index.html']) {
      const html = read(page)
      const bodyStart = html.indexOf('<body')
      const bodyContent = html.slice(html.indexOf('>', bodyStart) + 1)
      const rootIdx = bodyContent.indexOf('id="__docusaurus"')
      assert.ok(rootIdx !== -1, `${page} has no #__docusaurus root`)
      const match =
        /<div\b[^>]*aria-hidden="true"[^>]*data-nosnippet=""[^>]*inert=""[^>]*>[\s\S]*?<a\s[^>]*href="https:\/\/uppy\.io\/llms\.txt"[^>]*tabindex="-1"[^>]*>/.exec(
          bodyContent,
        )
      assert.ok(
        match,
        `${page} is missing the visually-hidden inert llms.txt directive`,
      )
      assert.ok(
        match.index < rootIdx,
        `${page} llms.txt directive must precede #__docusaurus`,
      )
    }
  })

  test('openapi.json is valid, complete, and matches the build', () => {
    const spec = JSON.parse(read('openapi.json'))
    assert.equal(spec.openapi, '3.1.0')
    assert.equal(spec.servers[0].url, 'https://uppy.io')
    assert.equal(spec.info.license, undefined)
    for (const p of [
      '/docs/{slug}/',
      '/docs/{slug}.md',
      '/docs/',
      '/docs.md',
      '/llms.txt',
      '/openapi.json',
      '/sitemap.xml',
    ]) {
      assert.ok(spec.paths[p]?.get, `spec is missing GET ${p}`)
    }
    assert.ok(
      fs.existsSync(path.join(buildDir, 'docs', 'index.html')) &&
        fs.existsSync(path.join(buildDir, 'docs.md')),
      'OpenAPI root documentation paths do not exist in the build',
    )
    for (const route of Object.keys(spec.paths)) {
      if (!route.startsWith('/docs/') || route.endsWith('.md')) continue
      assert.ok(route.endsWith('/'), `HTML docs path lacks slash: ${route}`)
    }
    // Every enum slug must be single-segment and actually built.
    const slugs = spec.paths['/docs/{slug}.md'].get.parameters[0].schema.enum
    assert.ok(slugs.length > 40, `expected many slugs, got ${slugs.length}`)
    for (const slug of slugs) {
      assert.ok(!slug.includes('/'), `multi-segment slug in enum: ${slug}`)
      assert.ok(
        fs.existsSync(path.join(buildDir, 'docs', `${slug}.md`)) &&
          fs.existsSync(path.join(buildDir, 'docs', slug, 'index.html')),
        `spec lists ${slug} but it was not built`,
      )
    }
    // And nothing llms.txt links may be missing from the spec.
    const literal = new Set(Object.keys(spec.paths))
    const slugSet = new Set(slugs)
    for (const [, route] of read('llms.txt').matchAll(
      /https:\/\/uppy\.io(\/docs\S*?\.md)\)/g,
    )) {
      const slug = route.replace(/^\/docs\//, '').replace(/\.md$/, '')
      assert.ok(
        slugSet.has(slug) || literal.has(route),
        `llms.txt links ${route} but the spec omits it`,
      )
    }
  })

  test('the 404 page gives agents somewhere to go', () => {
    const html = read('404.html')
    for (const target of [
      '/llms.txt',
      '/openapi.json',
      '/sitemap.xml',
      '/docs/quick-start',
    ]) {
      assert.ok(html.includes(target), `404 page should link to ${target}`)
    }
  })

  test('JSON-LD is emitted site-wide with the fields agents look for', () => {
    for (const page of [
      'index.html',
      '404.html',
      'docs/quick-start/index.html',
    ]) {
      const match =
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(
          read(page),
        )
      assert.ok(match, `${page} has no JSON-LD block`)
      const graph = JSON.parse(match[1])['@graph']
      const types = graph.map((n) => n['@type'])
      for (const t of ['Organization', 'WebSite', 'SoftwareApplication']) {
        assert.ok(types.includes(t), `${page} JSON-LD is missing ${t}`)
      }
      if (page !== 'index.html') continue
      const app = graph.find((n) => n['@type'] === 'SoftwareApplication')
      for (const f of [
        'name',
        'description',
        'codeRepository',
        'license',
        'offers',
      ]) {
        assert.ok(app[f], `SoftwareApplication is missing ${f}`)
      }
      // The capability summary in llms.txt and the JSON-LD must not drift.
      const summary = read('llms.txt')
        .split('\n\n')
        .slice(2, 4)
        .join(' ')
        .replace(/\s+/g, ' ')
      assert.match(summary, /^Uppy is an open source JavaScript file uploader/)
      assert.equal(app.description, summary)
      // A dangling @id reference gets silently dropped by consumers.
      const ids = new Set(graph.map((n) => n['@id']))
      assert.ok(ids.has(app.author['@id']), 'author @id does not resolve')
    }
  })

  test('the homepage is readable without JavaScript', () => {
    const html = read('index.html')
    assert.match(html, /<h1[^>]*>/)
    assert.match(html, /<meta[^>]*name="description"[^>]*content="[^"]{50,}"/)
    const text = html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    assert.ok(text.length > 500, `homepage text too thin: ${text.length}`)
  })
})

// Exercises the Worker's request handler against a stubbed GitHub Pages origin,
// so the negotiation and error paths are covered without a network or a
// Cloudflare runtime.
describe('worker request handling', () => {
  test('Dashboard redirects preserve the query and never fetch the origin', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', () =>
      assert.fail('Unexpected origin request'),
    )
    for (const method of ['GET', 'HEAD']) {
      for (const accept of ['text/html', 'text/markdown', 'application/json']) {
        for (const slash of ['', '/']) {
          for (const query of ['', '?source=docs&tag=a%20b&tag=c']) {
            const request = new Request(
              `https://uppy.io/examples/dashboard${slash}${query}`,
              {
                method,
                headers: { accept },
              },
            )
            const response = await worker.fetch(request)
            assert.equal(response.status, 301)
            assert.equal(
              response.headers.get('location'),
              `https://uppy.io/examples/${query}#dashboard`,
            )
            assert.equal(response.body, null)
          }
        }
      }
    }
    assert.equal(fetch.mock.callCount(), 0)
  })

  test('POST to the legacy Dashboard URL negotiates errors without redirecting', async (t) => {
    const response = new Response('Method not allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD', 'content-type': 'text/html' },
    })
    const fetch = t.mock.method(globalThis, 'fetch', () => response)
    const post = (accept) =>
      new Request('https://uppy.io/examples/dashboard', {
        method: 'POST',
        headers: { accept },
        body: 'test',
      })
    const htmlRequest = post('text/html')
    const jsonRequest = post('application/json')
    assert.equal(await worker.fetch(htmlRequest), response)
    const json = await worker.fetch(jsonRequest)
    assert.equal(json.status, 405)
    assert.equal(json.headers.get('allow'), 'GET, HEAD')
    assert.match(json.headers.get('content-type'), /application\/json/)
    const { error } = await json.json()
    assert.equal(error.status, 405)
    assert.equal(error.code, 'http_error')
    assert.deepEqual(
      fetch.mock.calls.map((call) => call.arguments),
      [[htmlRequest], [jsonRequest]],
    )
  })

  const origin = (url, init) => {
    const { pathname } = new URL(url)
    if (pathname === '/docs/quick-start.md') {
      if (init?.headers?.['if-none-match'] === '"twin-etag"')
        return new Response(null, {
          status: 304,
          headers: { etag: '"twin-etag"' },
        })
      return new Response('# Quick start\n', {
        status: 200,
        headers: { 'content-type': 'text/plain', etag: '"twin-etag"' },
      })
    }
    if (pathname === '/docs/quick-start/')
      return new Response('<html><h1>Quick start</h1></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    if (pathname === '/examples/')
      return new Response('<html><h1>Examples</h1></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', vary: 'Origin' },
      })
    if (pathname === '/img/logo.svg')
      return new Response('<svg/>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      })
    if (pathname === '/.well-known/skills/index.json')
      return new Response('{"skills":[]}\n', {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      })
    if (pathname === '/.well-known/skills/uppy/SKILL.md')
      return new Response('---\nname: uppy\n---\n', {
        status: 200,
        headers: { 'content-type': 'text/markdown; charset=utf-8' },
      })
    if (pathname === '/not-modified/')
      return new Response(null, { status: 304 })
    return new Response('<html>Page Not Found</html>', {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  const call = async (path, accept, method = 'GET', extraHeaders = {}) => {
    const real = globalThis.fetch
    globalThis.fetch = async (input, init) =>
      origin(typeof input === 'string' ? input : input.url, init)
    try {
      return await worker.fetch(
        new Request(`https://uppy.io${path}`, {
          method,
          headers: { ...(accept ? { accept } : {}), ...extraHeaders },
        }),
      )
    } finally {
      globalThis.fetch = real
    }
  }

  test('markdown agents get the twin; browsers get html; both Vary', async () => {
    const md = await call('/docs/quick-start/', 'text/markdown')
    assert.equal(md.status, 200)
    assert.equal(md.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(md.headers.get('vary'), 'Accept, Accept-Encoding')
    assert.match(await md.text(), /^# Quick start/)

    const html = await call('/docs/quick-start/', 'text/html,*/*;q=0.8')
    assert.match(html.headers.get('content-type'), /text\/html/)
    assert.match(html.headers.get('vary'), /Accept/)
  })

  test('a missing twin falls back to the html page, preserving its Vary', async () => {
    const res = await call('/examples/', 'text/markdown')
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /text\/html/)
    assert.equal(res.headers.get('vary'), 'Origin, Accept, Accept-Encoding')
  })

  test('errors negotiate: markdown 404, json 404, browser html 404', async () => {
    const md = await call('/does-not-exist/', 'text/markdown')
    assert.equal(md.status, 404)
    assert.match(md.headers.get('content-type'), /text\/markdown/)

    const json = await call('/does-not-exist/', 'application/json')
    assert.equal(json.status, 404)
    assert.equal((await json.json()).error.code, 'not_found')

    const mixedMarkdown = await call(
      '/does-not-exist/',
      'text/markdown;q=1, application/json;q=0.5',
    )
    assert.match(mixedMarkdown.headers.get('content-type'), /text\/markdown/)
    const mixedJson = await call(
      '/does-not-exist/',
      'application/json;q=1, text/markdown;q=0.5',
    )
    assert.match(mixedJson.headers.get('content-type'), /application\/json/)

    // Machine-readable paths must not bypass error negotiation.
    const asset = await call('/missing.json', 'application/json')
    assert.match(asset.headers.get('content-type'), /application\/json/)

    const html = await call('/does-not-exist/', 'text/html,*/*;q=0.8')
    assert.equal(html.status, 404)
    assert.match(html.headers.get('content-type'), /text\/html/)
  })

  test('conditional requests earn a 304; a bare 304 never crashes', async () => {
    const cond = await call('/docs/quick-start/', 'text/markdown', 'GET', {
      'if-none-match': '"twin-etag"',
    })
    assert.equal(cond.status, 304)
    assert.equal(cond.body, null)
    // A bodied 304 throws in the Workers runtime; it must pass through.
    const bare = await call('/not-modified/', 'application/json')
    assert.equal(bare.status, 304)
  })

  test('non-GET success responses and assets pass through untouched', async () => {
    const post = await call('/docs/quick-start/', 'text/markdown', 'POST')
    assert.match(post.headers.get('content-type'), /text\/html/)
    const asset = await call('/img/logo.svg', 'text/markdown')
    assert.equal(asset.headers.get('content-type'), 'image/svg+xml')
  })

  test('non-GET errors are structured for clients that prefer JSON', async () => {
    const post = await call('/does-not-exist/', 'application/json', 'POST')
    assert.equal(post.status, 404)
    assert.equal((await post.json()).error.code, 'not_found')
  })

  test('Agent Skills discovery files pass through untouched', async () => {
    for (const accept of ['application/json', 'text/markdown', undefined]) {
      const index = await call('/.well-known/skills/index.json', accept)
      assert.equal(index.status, 200)
      assert.equal(
        index.headers.get('content-type'),
        'application/json; charset=utf-8',
      )
      assert.deepEqual(await index.json(), { skills: [] })

      const skill = await call('/.well-known/skills/uppy/SKILL.md', accept)
      assert.equal(skill.status, 200)
      assert.equal(
        skill.headers.get('content-type'),
        'text/markdown; charset=utf-8',
      )
      assert.equal(await skill.text(), '---\nname: uppy\n---\n')
    }
  })
})
