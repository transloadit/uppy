const { fromMarkdown } = require('mdast-util-from-markdown')
const { simplematter } = require('simplematter')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const examples = require('../examples.json')
const frameworks = require('../frameworks.json')

const DOCS_DIR = 'docs'
const ROUTE_BASE = '/docs'
const EXAMPLES_ROUTE = '/examples'

// Agent Skills live in the repository root (`skills/<name>/SKILL.md`), so
// `npx skills add transloadit/uppy` installs them straight from GitHub. The
// build republishes the same bytes under both discovery conventions:
// `/.well-known/skills/` (the `skills` CLI's v0.1.0 index with a `files`
// list) and `/.well-known/agent-skills/` (Agent Skills Discovery v0.2.0, with
// a SHA-256 digest of the exact SKILL.md bytes).
const SKILLS_DIR = 'skills'
const WELL_KNOWN_SKILLS = '/.well-known/skills'
const WELL_KNOWN_AGENT_SKILLS = '/.well-known/agent-skills'
const AGENT_SKILLS_SCHEMA =
  'https://schemas.agentskills.io/discovery/0.2.0/schema.json'

// Hand-ordered task entry points for llms.txt. A route is only listed once it
// has been built, so guides that are not published yet are skipped instead of
// becoming dead links.
const COMMON_TASKS = [
  {
    route: '/docs/guides/nextjs-s3',
    task: 'Upload from the browser straight to S3 or Cloudflare R2 with presigned URLs.',
  },
  {
    route: '/docs/guides/cloudflare-r2-s3-multipart',
    task: 'Upload large files straight to Cloudflare R2 or AWS S3 with multipart uploads and no Companion server.',
  },
  {
    route: '/docs/guides/supabase-storage',
    task: '`@uppy/tus` sends each request with the user’s Supabase access token, so Storage policies apply.',
  },
  {
    route: '/docs/guides/vercel-blob',
    task: 'A Next.js route checks the session and returns a signed URL; XHR Upload sends the file to Blob.',
  },
  {
    route: '/docs/tus',
    task: 'Resume large uploads after network failures with the tus protocol.',
  },
  {
    route: '/docs/guides/building-your-own-ui-with-uppy',
    task: 'Build a custom upload UI with headless components and hooks.',
  },
  {
    route: '/docs/guides/headless-tailwind-shadcn',
    task: 'Build a custom Tailwind CSS and shadcn/ui upload UI with headless components and hooks.',
  },
  {
    route: '/docs/compressor',
    task: 'Compress, resize or convert images in the browser before upload.',
  },
  {
    route: '/docs/guides/troubleshooting-uploads',
    task: 'Diagnose failing uploads.',
  },
  {
    route: '/docs/guides/compress-resize-before-upload',
    task: 'Compress and resize images before upload.',
  },
  {
    route: '/docs/guides/heic-to-jpeg',
    task: 'Convert HEIC photos to JPEG before upload.',
  },
  {
    route: '/docs/guides/ai-app-builders',
    task: 'Add uploads to apps built with AI app builders.',
  },
]

// Reads every `skills/<name>/SKILL.md`, validates its frontmatter, and writes
// it byte-for-byte under both well-known prefixes together with their indexes.
async function emitAgentSkills(siteDir, outDir, site) {
  const skillsRoot = path.resolve(siteDir, '..', SKILLS_DIR)
  const skills = []
  for (const entry of await fs.readdir(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const source = path.join(skillsRoot, entry.name, 'SKILL.md')
    // Raw bytes: the digest must match exactly what is served.
    const raw = await fs.readFile(source)
    const [frontmatter] = simplematter(raw.toString('utf8'))
    const { name, description } = frontmatter ?? {}
    if (name !== entry.name || typeof description !== 'string') {
      throw new Error(
        `[agent-readiness] ${path.relative(skillsRoot, source)} needs frontmatter with \`name: ${entry.name}\` and a \`description\``,
      )
    }
    skills.push({
      name,
      description,
      raw,
      digest: `sha256:${crypto.createHash('sha256').update(raw).digest('hex')}`,
    })
  }
  skills.sort((a, b) => a.name.localeCompare(b.name))
  if (!skills.length) {
    throw new Error(`[agent-readiness] no skills found in ${skillsRoot}`)
  }

  for (const prefix of [WELL_KNOWN_SKILLS, WELL_KNOWN_AGENT_SKILLS]) {
    for (const { name, raw } of skills) {
      const dir = path.join(outDir, prefix.replace(/^\//, ''), name)
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, 'SKILL.md'), raw)
    }
  }

  const json = (value) => `${JSON.stringify(value, null, 2)}\n`
  await fs.writeFile(
    path.join(outDir, WELL_KNOWN_SKILLS.replace(/^\//, ''), 'index.json'),
    json({
      skills: skills.map(({ name, description }) => ({
        name,
        description,
        files: ['SKILL.md'],
      })),
    }),
  )
  await fs.writeFile(
    path.join(outDir, WELL_KNOWN_AGENT_SKILLS.replace(/^\//, ''), 'index.json'),
    json({
      $schema: AGENT_SKILLS_SCHEMA,
      skills: skills.map(({ name, description, digest }) => ({
        name,
        type: 'skill-md',
        description,
        url: `${site}${WELL_KNOWN_AGENT_SKILLS}/${name}/SKILL.md`,
        digest,
      })),
    }),
  )
  return skills
}

async function walk(dir) {
  const out = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else if (/\.mdx?$/.test(entry.name)) out.push(full)
  }
  return out
}

// Mirrors Docusaurus' own id -> route rules: path relative to the docs root,
// extension dropped, a trailing `index`/`README` collapsing to its folder, and
// an explicit frontmatter `slug` winning over all of it.
function routeFor(relPath, slug) {
  if (slug) {
    return slug.startsWith('/')
      ? path.posix.join(ROUTE_BASE, slug)
      : path.posix.join(ROUTE_BASE, path.posix.dirname(relPath), slug)
  }
  const id = relPath
    .replace(/\.mdx?$/, '')
    .replace(/(^|\/)(index|README)$/i, '')
  return path.posix.join(ROUTE_BASE, id)
}

// MDX pages open with a preamble of `import`/`export` statements for their JSX
// components. That is build machinery, not documentation. Imports of local
// Markdown partials (the `_*.mdx` files) are inlined -- they hold real shared
// documentation, and dropping them would publish twins missing whole sections.
// Imports of JSX components are stripped; their usages remain as-is in the
// body.
// Limitation: partials are used prop-less (`<CompanionOptions />`) in this repo,
// so plain body substitution is exact. If a partial ever takes props, this
// needs a real MDX render instead.
const IMPORT_RE = /^import\s+(\w+)\s+from\s+['"]([^'"]+)['"];?\s*$/

function inlinePartials(body, fileDir, loadPartial) {
  // One statement is a single line, or a braced specifier list spanning lines
  // (`import {\n  a,\n} from 'b'`). Semicolons are optional, so a statement
  // must never extend past its own braces: a later prose line that happens to
  // start with "from" would otherwise swallow the page up to that line.
  const statement =
    /^\s*(?:import|export)\s(?:[^\n{]*\{[^}]*\}\s*from\s[^\n]*|[^\n]*)$/m

  const partials = new Map()
  let rest = body.replace(/^\s+/, '')
  for (;;) {
    const match = statement.exec(rest)
    if (match?.index !== 0) break
    const imp = IMPORT_RE.exec(match[0].trim())
    if (imp && /\.mdx?$/.test(imp[2]) && imp[2].startsWith('.')) {
      partials.set(imp[1], path.join(fileDir, imp[2]))
    }
    rest = rest.slice(match[0].length).replace(/^\s+/, '')
  }

  for (const [name, partialPath] of partials) {
    const usage = new RegExp(`<${name}\\s*/>`, 'g')
    if (!usage.test(rest)) continue
    // A replacement function keeps `$&`, `$\`` and `$'` in Markdown code
    // samples literal instead of interpreting them as String.replace tokens.
    rest = rest.replace(usage, () => loadPartial(partialPath))
  }
  return rest.trim()
}

// Source-relative links must point at the generated route, not at an `.mdx`
// file that does not exist in the deployed site. Resolve through the same
// route map used for the twins so frontmatter slugs remain authoritative.
function rewriteLocalDocLinks(body, file, routeByFile) {
  return body.replace(
    /(\]\()(\.[^)\s?#]+\.mdx?)([?#][^)\s]*)?(\))/g,
    (match, prefix, reference, suffix = '', close) => {
      const target = path.resolve(path.dirname(file), reference)
      const route = routeByFile.get(target)
      return route ? `${prefix}${route}.md${suffix}${close}` : match
    },
  )
}

// Rewrites root-relative Markdown links, images, and reference definitions
// (`/docs/...`, `/img/...`) to absolute `${site}/...` URLs using a CommonMark
// AST (`mdast-util-from-markdown`), so code blocks (fenced, tilde, nested,
// list-contained, indented) and inline code spans are preserved untouched.
function findDestinationOffset(source, node) {
  const start = node.position?.start?.offset
  const end = node.position?.end?.offset
  if (typeof start !== 'number' || typeof end !== 'number') return -1

  if (node.type === 'definition') {
    // `[label]: destination` — advance past the label closing `]:`.
    let i = start
    while (i < end && source[i] !== '[') i += 1
    i += 1
    while (i < end) {
      if (source[i] === '\\' && i + 1 < end) {
        i += 2
        continue
      }
      if (source[i] === ']' && source[i + 1] === ':') {
        i += 2
        break
      }
      i += 1
    }
    while (
      i < end &&
      (source[i] === ' ' || source[i] === '\t' || source[i] === '\n')
    ) {
      i += 1
    }
    if (source[i] === '<') i += 1
    return source[i] === '/' && source[i + 1] !== '/' ? i : -1
  }

  // `link` or `image`: advance past the closing `]` of `[text]` / `![alt]`
  // into `(destination ...)`.
  let i
  if (node.type === 'link' && node.children?.length) {
    const lastEnd = node.children.at(-1)?.position?.end?.offset
    i = typeof lastEnd === 'number' ? lastEnd : start + 1
    while (i < end && !(source[i] === ']' && source[i + 1] === '(')) i += 1
    if (i >= end) return -1
    i += 2
  } else {
    i = node.type === 'image' ? start + 2 : start + 1
    let depth = 1
    while (i < end && depth > 0) {
      if (source[i] === '\\' && i + 1 < end) {
        i += 2
        continue
      }
      if (source[i] === '[') depth += 1
      else if (source[i] === ']') depth -= 1
      i += 1
    }
    if (source[i] !== '(') return -1
    i += 1
  }
  while (
    i < end &&
    (source[i] === ' ' || source[i] === '\t' || source[i] === '\n')
  ) {
    i += 1
  }
  if (source[i] === '<') i += 1
  return source[i] === '/' && source[i + 1] !== '/' ? i : -1
}

function absolutizeSiteLinks(body, site) {
  const source = body.replace(/\r\n/g, '\n')
  const tree = fromMarkdown(source)
  const offsets = []

  const visit = (node) => {
    if (
      (node.type === 'link' ||
        node.type === 'image' ||
        node.type === 'definition') &&
      typeof node.url === 'string' &&
      /^\/(?!\/)/.test(node.url)
    ) {
      const offset = findDestinationOffset(source, node)
      if (offset !== -1) offsets.push(offset)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child)
    }
  }
  visit(tree)

  if (!offsets.length) return source
  offsets.sort((a, b) => b - a)
  let out = source
  for (const offset of offsets) {
    out = `${out.slice(0, offset)}${site}${out.slice(offset)}`
  }
  return out
}

const FRAMEWORK_LINKS = frameworks
  .map(({ name, description, link }) =>
    description
      ? `- [${name}](${link}) — ${description}`
      : `- [${name}](${link})`,
  )
  .join('\n')

function firstParagraph(body) {
  for (const block of body.split(/\r?\n\r?\n/)) {
    const text = block.trim()
    if (!text || text.startsWith('#') || text.startsWith(':::')) continue
    if (text.startsWith('import ') || text.startsWith('export ')) continue
    // Links flattened to their text: a mid-link truncation would leave an
    // unmatched bracket in llms.txt.
    const flat = text
      .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<(https?:\/\/[^>]+)>/g, '$1')
      .replace(/\s+/g, ' ')
    if (flat.length <= 200) return flat
    return `${flat.slice(0, flat.lastIndexOf(' ', 200))}…`
  }
  return ''
}

// <UppyCdnExample> renders the same CDN code block the site shows, minus React.
// The surrounding caution is condensed for the Markdown twin.
const uppyVersion = require('uppy/package.json').version

function renderCdnExample(_match, props, inner) {
  const attr = (name, fallback) =>
    new RegExp(`${name}="([^"]+)"`).exec(props)?.[1] ?? fallback
  const cssName = attr('uppyCssName', 'uppy.min.css')
  const jsName = attr('uppyJsName', 'uppy.min.mjs')
  const jsUrl = `https://releases.transloadit.com/uppy/v${uppyVersion}/${jsName}`

  const lines = inner
    .replace(/^[\s{`]+|[`}\s]+$/g, '')
    .split('\n')
    .map((line) => `  ${line.trim()}`)
    .join('\n')
    .replace(/{{UPPY_JS_URL}}/g, jsUrl)

  return [
    '> **Caution:** this CDN bundle contains most Uppy plugins, so it is not',
    '> recommended for production. It is useful to get started quickly.',
    '',
    '```html',
    '<!-- 1. Add CSS to `<head>` -->',
    `<link href="https://releases.transloadit.com/uppy/v${uppyVersion}/${cssName}" rel="stylesheet">`,
    '',
    '<!-- 2. Initialize -->',
    '<div id="uppy"></div>',
    '',
    '<script type="module">',
    lines,
    '</script>',
    '```',
  ].join('\n')
}

// Docusaurus MDX pages use a handful of JSX components. In the Markdown twins
// these are demoted to plain Markdown where the content is recoverable
// (tab wrappers, links, inline item lists) and replaced with an explicit
// pointer to the rendered page where it is not (live demos, TSX-only
// content). Leaving raw JSX would silently omit content; a visible pointer
// is honest about what the Markdown version lacks.
function demoteJsxChunk(text, pageUrl, frameworkLinks) {
  let out = text

  // <Tabs>/<TabItem> are layout: keep the content, turn labels into bold.
  out = out.replace(/<Tabs[^>]*>|<\/Tabs>/g, '')
  out = out.replace(
    /<TabItem[^>]*?(?:label|value)="([^"]+)"[^>]*>/g,
    (m, label) => {
      const better = /label="([^"]+)"/.exec(m)
      return `**${better ? better[1] : label}**\n`
    },
  )
  out = out.replace(/<\/TabItem>/g, '')

  // Docusaurus <Link> is a plain link.
  out = out.replace(
    /<Link\s+(?:to|href)="([^"]+)"[^>]*>([\s\S]*?)<\/Link>/g,
    '[$2]($1)',
  )

  // QuickStartLinks carries its items inline in the MDX; render them.
  out = out.replace(/<QuickStartLinks[\s\S]*?\/>/g, (m) => {
    const items = [
      ...m.matchAll(
        /name:\s*'([^']*)'[\s\S]*?description:\s*'([^']*)'[\s\S]*?link:\s*'([^']*)'/g,
      ),
    ]
    return items
      .map(([, name, desc, link]) => `- [${name}](${link}) — ${desc}`)
      .join('\n')
  })

  if (frameworkLinks) {
    out = out.replace(/<Frameworks\s*\/>/g, () => frameworkLinks)
  }

  // Anything left is a live demo or TSX-only content: say so, and say where
  // the rendered version lives, instead of dropping it silently.
  out = out.replace(
    /<[A-Z][A-Za-z]*(?:\s[^<>]*?)?\/>/g,
    `*(A rendered component is omitted from the Markdown version — see ${pageUrl} for the full page.)*`,
  )

  // Collapse runs of identical omission notes.
  out = out.replace(/(\*\(A rendered component[^)]*\)\*)(\s*\1)+/g, '$1')

  return out
}

function demoteJsx(body, pageUrl, frameworkLinks) {
  // Render this wrapper before protecting Markdown code spans: its JavaScript
  // template can itself contain escaped backticks, which are not Markdown code.
  const renderedCdnExamples = body.replace(
    /^[ \t]*<UppyCdnExample([^>]*)>([\s\S]*?)<\/UppyCdnExample>/gm,
    renderCdnExample,
  )

  // Fenced code blocks and inline code spans are documentation and must
  // survive untouched.
  return renderedCdnExamples
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((chunk, i) =>
      i % 2 ? chunk : demoteJsxChunk(chunk, pageUrl, frameworkLinks),
    )
    .join('')
    .replace(/\n{3,}/g, '\n\n')
}

// An OpenAPI description of the documentation *content* API: the pages, their
// Markdown twins, and the machine-readable indexes. Generated from the same
// page list as llms.txt so the two can never disagree. This describes what
// uppy.io actually serves -- every response here is reproducible with curl.
function buildOpenApi(siteConfig, site, pages) {
  // The root docs page (route /docs) gets its own literal path entries; the
  // {slug} parameter cannot express an empty value. Slugs containing a slash
  // also get literal entries: a single path parameter never matches across
  // `/` (a generated client would percent-encode it), so enum-ing them under
  // {slug} would document requests that 404.
  const allSlugs = pages
    .filter(({ route }) => route.startsWith(`${ROUTE_BASE}/`))
    .map(({ route }) => route.slice(ROUTE_BASE.length + 1))
    .filter(Boolean)
  const slugs = allSlugs.filter((slug) => !slug.includes('/'))
  const nested = allSlugs.filter((slug) => slug.includes('/'))

  const literalPage = (route, title) => ({
    get: {
      tags: ['pages'],
      operationId: `get${route.replace(/[^a-zA-Z0-9]+/g, '_')}`,
      summary: `Fetch ${title} as HTML.`,
      responses: {
        200: {
          description: 'The rendered page.',
          content: { 'text/html': { schema: { type: 'string' } } },
        },
      },
    },
  })
  const literalMd = (route, title) => ({
    get: {
      tags: ['pages'],
      operationId: `get${route.replace(/[^a-zA-Z0-9]+/g, '_')}_md`,
      summary: `Fetch ${title} as Markdown.`,
      responses: {
        200: {
          description: 'The page source.',
          content: { 'text/markdown': { schema: { type: 'string' } } },
        },
      },
    },
  })

  const literalPaths = {}
  for (const { route, title } of pages) {
    if (route.startsWith(`${ROUTE_BASE}/`)) continue
    literalPaths[`${route}/`] = literalPage(`${route}/`, title)
    literalPaths[`${route}.md`] = literalMd(`${route}.md`, title)
  }
  for (const slug of nested) {
    literalPaths[`/docs/${slug}/`] = literalPage(`/docs/${slug}/`, `"${slug}"`)
    literalPaths[`/docs/${slug}.md`] = literalMd(
      `/docs/${slug}.md`,
      `"${slug}"`,
    )
  }

  const notFound = {
    description:
      'No such page. The body links llms.txt (the documentation index), llms-full.txt (the full documentation), openapi.json and the sitemap so a client can recover.',
    content: { 'text/html': { schema: { type: 'string' } } },
  }

  const plainText = (description) => ({
    description,
    content: { 'text/plain': { schema: { type: 'string' } } },
  })

  return {
    openapi: '3.1.0',
    info: {
      title: `${siteConfig.title} documentation content API`,
      summary: 'Read-only HTTP access to the Uppy documentation.',
      description: [
        'uppy.io serves its documentation as static files. Every documentation page is',
        'available as HTML and as Markdown. For Markdown, replace the HTML path’s',
        'trailing slash with `.md` (`/docs/quick-start/` becomes `/docs/quick-start.md`).',
        'The whole corpus is indexed by llms.txt.',
        '',
        'This is a content API, not a service API: every operation is a GET,',
        'nothing is authenticated, and nothing has side effects. The Uppy',
        '*server* component is Companion, which is documented separately at',
        `${site}/docs/companion.`,
      ].join('\n'),
      version: '1.0.0',
    },
    servers: [{ url: site }],
    tags: [
      {
        name: 'pages',
        description: 'Documentation pages, as HTML or Markdown.',
      },
      { name: 'indexes', description: 'Machine-readable indexes of the site.' },
    ],
    paths: {
      ...literalPaths,
      '/docs/{slug}/': {
        get: {
          tags: ['pages'],
          operationId: 'getDocPage',
          summary: 'Fetch a documentation page as HTML.',
          parameters: [
            {
              name: 'slug',
              in: 'path',
              required: true,
              description:
                'Single-segment page identifier. Nested pages (a slug containing a slash) are described as literal paths in this document.',
              schema: { type: 'string', enum: slugs },
            },
          ],
          responses: {
            200: {
              description: 'The rendered page.',
              content: { 'text/html': { schema: { type: 'string' } } },
            },
            404: notFound,
          },
        },
      },
      '/docs/{slug}.md': {
        get: {
          tags: ['pages'],
          operationId: 'getDocPageMarkdown',
          summary: 'Fetch the same page as Markdown.',
          description:
            'Preferred for agents: the Markdown is the documentation source, without site chrome.',
          parameters: [
            {
              name: 'slug',
              in: 'path',
              required: true,
              description:
                'Single-segment page identifier. Nested pages (a slug containing a slash) are described as literal paths in this document.',
              schema: { type: 'string', enum: slugs },
            },
          ],
          responses: {
            200: {
              description: 'The page source.',
              content: { 'text/markdown': { schema: { type: 'string' } } },
            },
            404: notFound,
          },
        },
      },
      '/llms.txt': {
        get: {
          tags: ['indexes'],
          operationId: 'getLlmsIndex',
          summary: 'Index of the documentation, in llmstxt.org format.',
          responses: {
            200: plainText(
              `An llmstxt.org index linking every page's Markdown twin.`,
            ),
          },
        },
      },
      '/llms-full.txt': {
        get: {
          tags: ['indexes'],
          operationId: 'getLlmsFull',
          summary: 'The entire documentation as one Markdown file.',
          responses: {
            200: plainText('Every documentation page, concatenated.'),
          },
        },
      },
      '/openapi.json': {
        get: {
          tags: ['indexes'],
          operationId: 'getOpenApi',
          summary: 'OpenAPI 3.1 description of this documentation content API.',
          responses: {
            200: {
              description: 'This OpenAPI document.',
              content: {
                'application/json': { schema: { type: 'object' } },
              },
            },
          },
        },
      },
      '/sitemap.xml': {
        get: {
          tags: ['indexes'],
          operationId: 'getSitemap',
          summary: 'Every URL on this site.',
          responses: {
            200: {
              description: 'A urlset sitemap.',
              content: { 'application/xml': { schema: { type: 'string' } } },
            },
          },
        },
      },
      '/robots.txt': {
        get: {
          tags: ['indexes'],
          operationId: 'getRobots',
          summary: 'Crawler policy, pointing at the sitemap.',
          responses: { 200: plainText('A robots.txt naming the sitemap.') },
        },
      },
      [`${WELL_KNOWN_SKILLS}/index.json`]: {
        get: {
          tags: ['indexes'],
          operationId: 'getSkillsIndex',
          summary:
            'Agent Skills index for the `skills` CLI (v0.1.0 format, `files` list).',
          responses: {
            200: {
              description:
                'Lists each skill with its name, description and files, served next to the index.',
              content: {
                'application/json': { schema: { type: 'object' } },
              },
            },
          },
        },
      },
      [`${WELL_KNOWN_AGENT_SKILLS}/index.json`]: {
        get: {
          tags: ['indexes'],
          operationId: 'getAgentSkillsIndex',
          summary: 'Agent Skills Discovery index (v0.2.0).',
          responses: {
            200: {
              description:
                'Lists each skill with its SKILL.md URL and a SHA-256 digest of its bytes.',
              content: {
                'application/json': { schema: { type: 'object' } },
              },
            },
          },
        },
      },
    },
  }
}

module.exports = function agentReadiness(context) {
  const { siteDir, siteConfig } = context
  const site = siteConfig.url.replace(/\/$/, '')
  const exampleLinks = [...examples.headless, ...examples.more].map(
    ({ directory, title, description, guide }) => {
      const source = `${examples.repository}/${directory}`
      return guide
        ? `- [${title}](${site}${guide.route}.md): ${description} [Example source](${source}).`
        : `- [${title}](${source}): ${description}`
    },
  )

  return {
    name: 'agent-readiness',

    injectHtmlTags() {
      return {
        preBodyTags: [
          {
            tagName: 'div',
            attributes: {
              'aria-hidden': 'true',
              'data-nosnippet': '',
              inert: '',
              style:
                'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;user-select:none',
            },
            innerHTML: `For AI agents: see <a href="${site}/llms.txt" tabindex="-1">${site}/llms.txt</a> for the complete documentation index, or replace a documentation page’s trailing slash with <code>.md</code> for Markdown.`,
          },
        ],
      }
    },

    async postBuild({ outDir }) {
      const docsRoot = path.join(siteDir, DOCS_DIR)
      const files = (await walk(docsRoot)).sort()

      const pages = []
      const sourcePages = []
      const skipped = []

      // Loads a `_*.mdx` partial for inlining: frontmatter off, its own
      // preamble stripped (partials may import components too).
      const partialCache = new Map()
      const loadPartial = (partialPath) => {
        if (!partialCache.has(partialPath)) {
          const raw = require('node:fs').readFileSync(partialPath, 'utf8')
          const [, body] = simplematter(raw)
          partialCache.set(
            partialPath,
            inlinePartials(body, path.dirname(partialPath), loadPartial),
          )
        }
        return partialCache.get(partialPath)
      }

      for (const file of files) {
        const relPath = path.relative(docsRoot, file).split(path.sep).join('/')
        const raw = await fs.readFile(file, 'utf8')
        const [frontmatter, body] = simplematter(raw)
        // Empty or comment-only frontmatter parses to `null`, not `undefined`.
        const data = frontmatter ?? {}
        const route = routeFor(relPath, data.slug)

        // The built HTML is the source of truth for which routes exist. If a
        // doc did not produce one, our route guess is wrong -- say so loudly
        // rather than publishing a link that 404s.
        const builtHtml = path.join(
          outDir,
          route.replace(/^\//, ''),
          'index.html',
        )
        try {
          await fs.access(builtHtml)
        } catch {
          skipped.push(relPath)
          continue
        }

        const title =
          data.title ||
          (/^#\s+(.+)$/m.exec(body)?.[1] ?? '').trim() ||
          path.basename(relPath, path.extname(relPath))

        sourcePages.push({
          file,
          route,
          title,
          description: data.description || firstParagraph(body),
          body,
        })
      }

      const routeByFile = new Map(
        sourcePages.map(({ file, route }) => [path.resolve(file), route]),
      )
      for (const page of sourcePages) {
        pages.push({
          route: page.route,
          title: page.title,
          description: page.description,
          body: absolutizeSiteLinks(
            demoteJsx(
              rewriteLocalDocLinks(
                inlinePartials(page.body, path.dirname(page.file), loadPartial),
                page.file,
                routeByFile,
              ),
              `${site}${page.route}`,
              FRAMEWORK_LINKS,
            ),
            site,
          ),
        })
      }

      await fs.access(path.join(outDir, 'examples', 'index.html'))
      pages.push({
        route: EXAMPLES_ROUTE,
        title: examples.title,
        description: examples.description,
        body: [
          `# ${examples.title}`,
          '',
          examples.description,
          'Browse the source projects and follow the setup guides for code examples.',
          '',
          ...exampleLinks,
          '',
          `[Try the interactive demos](${site}${EXAMPLES_ROUTE}/).`,
        ].join('\n'),
      })

      // Quick start is the entry point agents should read first; everything
      // else reads better alphabetically than in file-path order.
      pages.sort((a, b) => {
        const rank = (p) => (p.route === '/docs/quick-start' ? 0 : 1)
        return rank(a) - rank(b) || a.title.localeCompare(b.title)
      })

      // `.md` twin next to each built page, so an agent can fetch the Markdown
      // source by URL even where the host cannot content-negotiate.
      const mdDirective = `> For the complete documentation index, see [llms.txt](${site}/llms.txt).`
      for (const page of pages) {
        const target = path.join(outDir, `${page.route.replace(/^\//, '')}.md`)
        await fs.mkdir(path.dirname(target), { recursive: true })
        const normalized = page.body.replace(/\r\n/g, '\n')
        let content
        if (normalized.startsWith('# ')) {
          const newline = normalized.indexOf('\n')
          const heading =
            newline === -1 ? normalized : normalized.slice(0, newline)
          const rest =
            newline === -1
              ? ''
              : normalized.slice(newline + 1).replace(/^\n+/, '')
          content = rest
            ? `${heading}\n\n${mdDirective}\n\n${rest}\n\nSource: ${site}${page.route}\n`
            : `${heading}\n\n${mdDirective}\n\nSource: ${site}${page.route}\n`
        } else {
          content = `# ${page.title}\n\n${mdDirective}\n\nSource: ${site}${page.route}\n\n${normalized}\n`
        }
        await fs.writeFile(target, content)
      }

      const skills = await emitAgentSkills(siteDir, outDir, site)

      const pageByRoute = new Map(pages.map((p) => [p.route, p]))
      const commonTasks = COMMON_TASKS.filter(({ route }) =>
        pageByRoute.has(route),
      ).map(
        ({ route, task }) =>
          `- [${pageByRoute.get(route).title}](${site}${route}.md): ${task}`,
      )

      // Keep this capability summary synchronized with the SoftwareApplication
      // JSON-LD in docusaurus.config.js and the supported integration docs.
      const index = [
        `# ${siteConfig.title}`,
        '',
        `> ${siteConfig.tagline}`,
        '',
        'Uppy is an open source JavaScript file uploader for the browser. It',
        'uploads from disk and from remote sources such as Google Drive, Dropbox',
        'and OneDrive, resumes interrupted uploads over the tus protocol, and has',
        'official bindings for React, Vue, Svelte and Angular.',
        '',
        'It uploads directly to S3, Cloudflare R2, Supabase Storage and Vercel',
        'Blob, and can compress or resize images in the browser before upload.',
        'Uppy is MIT licensed and works without any paid service.',
        '',
        '`@uppy/aws-s3` is the uploader for S3 and S3-compatible storage.',
        '`@uppy/s3` (experimental) browses, imports, and optionally manages files in a bucket; it is not an uploader.',
        '',
        'Agent Skill: install it with `npx -y skills add transloadit/uppy`, or',
        `fetch the [skills index](${site}${WELL_KNOWN_SKILLS}/index.json).`,
        '',
        'For a Markdown twin, replace the HTML URL’s trailing slash with `.md`',
        '(`/docs/quick-start/` becomes `/docs/quick-start.md`).',
        '',
        ...(commonTasks.length
          ? ['## Common tasks', '', ...commonTasks, '']
          : []),
        '## Documentation',
        '',
        ...pages
          .filter(({ route }) => route !== EXAMPLES_ROUTE)
          .map(
            (p) =>
              `- [${p.title}](${site}${p.route}.md)${p.description ? `: ${p.description}` : ''}`,
          ),
        '',
        '## Examples',
        '',
        `- [Examples index](${site}${EXAMPLES_ROUTE}.md): ${examples.description}`,
        ...exampleLinks,
        '',
        '## Optional',
        '',
        `- [OpenAPI](${site}/openapi.json): Machine-readable description of the documentation content API.`,
        `- [Blog](${site}/blog): Release notes and announcements.`,
        `- [Sitemap](${site}/sitemap.xml): Every URL on this site.`,
        `- [Source](https://github.com/transloadit/uppy): The Uppy monorepo on GitHub.`,
        `- [Agent Skills](${site}${WELL_KNOWN_SKILLS}/index.json): Official Uppy Agent Skill for coding agents.`,
        `- [Agent Skills (v0.2.0)](${site}${WELL_KNOWN_AGENT_SKILLS}/index.json): Agent Skills Discovery index with SHA-256 digest.`,
        // Transloadit stays last: it is optional, and Uppy works without it.
        `- [Transloadit](https://transloadit.com/): The company that maintains Uppy; optional hosted file processing.`,
        '',
      ].join('\n')

      const full = [
        `# ${siteConfig.title} — full documentation`,
        '',
        `> ${siteConfig.tagline}`,
        '',
        ...pages.flatMap((p) => [
          '---',
          '',
          `Source: ${site}${p.route}`,
          '',
          p.body.startsWith('# ') ? p.body : `# ${p.title}\n\n${p.body}`,
          '',
        ]),
      ].join('\n')

      await fs.writeFile(path.join(outDir, 'llms.txt'), index)
      await fs.writeFile(path.join(outDir, 'llms-full.txt'), full)
      await fs.writeFile(
        path.join(outDir, 'openapi.json'),
        `${JSON.stringify(buildOpenApi(siteConfig, site, pages), null, 2)}\n`,
      )

      console.log(
        `[agent-readiness] ${pages.length} pages -> llms.txt, llms-full.txt, openapi.json, .md twins; ${skills.length} agent skill(s) -> ${WELL_KNOWN_SKILLS}, ${WELL_KNOWN_AGENT_SKILLS}`,
      )
      // `_`-prefixed files are partials, consumed by inlinePartials above;
      // them having no route of their own is expected. Anything else
      // missing a route means the route derivation disagrees with
      // Docusaurus -- fail the build rather than silently publishing an
      // index without that page.
      const unexpected = skipped.filter(
        (rel) => !path.basename(rel).startsWith('_'),
      )
      if (unexpected.length) {
        throw new Error(
          `[agent-readiness] no built route for: ${unexpected.join(', ')} -- route derivation is out of sync with Docusaurus`,
        )
      }
    },
  }
}

module.exports.absolutizeSiteLinks = absolutizeSiteLinks
