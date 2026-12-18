import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'

import transloaditUtm from '../src/rehype/transloadit-utm.cjs'
import { htmlToText } from '../src/utils/html-to-text.ts'
import transloaditUrl from '../src/utils/transloadit-url.cjs'

const origin = 'https://transloadit.com'
const buildDir = path.resolve(import.meta.dirname, '../build')

test('preserves query encoding, repeated parameters and fragments and is idempotent', () => {
  const href = 'https://Transloadit.COM:443/pricing?plan=one%20two&plan=~#free'
  const tagged = transloaditUrl(href, 'docs', 'companion')
  assert.equal(
    tagged,
    `${origin}/pricing?plan=one%20two&plan=~&utm_source=uppy&utm_medium=referral&utm_campaign=uppy-docs&utm_content=companion-pricing#free`,
  )
  assert.equal(transloaditUrl(tagged, 'home', 'home-hero'), tagged)
})

test('leaves other hosts, invalid URLs, assets and existing campaigns untouched', () => {
  for (const href of [
    '/pricing/',
    '//transloadit.com/',
    'https:transloadit.com',
    'https:///transloadit.com',
    'https://transloadit.com:bad/',
    'https://transloadit.com/invalid path',
    'mailto:hello@transloadit.com',
    'ftp://transloadit.com/',
    'https://user:pass@transloadit.com/',
    'https://transloadit.com:8080/',
    'https://transloadit.com.example.org/',
    'https://nottransloadit.com/',
    'https://www.transloadit.com/',
    'https://api2.transloadit.com/companion/',
    'https://api2-us-east-1.transloadit.com/companion/',
    'https://releases.transloadit.com/uppy/',
    'https://community.transloadit.com/',
    `${origin}/assets/logo`,
    `${origin}/downloads/latest`,
    `${origin}/robots.txt`,
    `${origin}/files/archive.ZIP?version=1`,
    `${origin}/samples/demo.wav`,
    `${origin}/samples/demo.mov`,
    `${origin}/logo.svg#icon`,
    `${origin}/file?download`,
    `${origin}/?utm_source=uppy`,
    `${origin}/?a=1&UTM_term=existing#fragment`,
    `${origin}/?utm_custom=`,
  ]) {
    assert.equal(transloaditUrl(href, 'docs', 'companion'), href)
  }
})

test('bounds campaign cardinality and keeps the pricing suffix within 255 characters', () => {
  assert.throws(() => transloaditUrl(origin, 'unknown', 'example'))
  const href = transloaditUrl(`${origin}/pricing/`, 'blog', 'é'.repeat(300))
  const content = new URL(href).searchParams.get('utm_content')
  assert.equal(content, `${'é'.repeat(247)}-pricing`)
  const longSlug = `${'a'.repeat(248)}-pricing`
  const url = new URL(transloaditUrl(`${origin}/pricing/`, 'docs', longSlug))
  assert.equal(
    url.searchParams.get('utm_content'),
    `${'a'.repeat(247)}-pricing`,
  )
})

test('does not repeat pricing in a pricing page slug', () => {
  for (const slug of ['pricing', 'guides-pricing']) {
    const url = new URL(transloaditUrl(`${origin}/pricing/`, 'docs', slug))
    assert.equal(url.searchParams.get('utm_content'), slug)
  }
})

const anchor = (properties = {}) => ({
  type: 'element',
  tagName: 'a',
  properties: { href: origin, ...properties },
})

test('only the privacy policy gets the privacy campaign, even with a shared pages processor', () => {
  const transform = transloaditUtm({ section: 'pages' })
  for (const [file, campaign, placement] of [
    [
      'C:\\site\\src\\pages\\privacy-policy.mdx',
      'uppy-privacy',
      'privacy-policy',
    ],
    ['/site/src/pages/about/team.md', 'uppy-pages', 'about-team'],
    ['privacy-policy.md', 'uppy-privacy', 'privacy-policy'],
  ]) {
    const link = anchor()
    transform(link, { path: file })
    const params = new URL(link.properties.href).searchParams
    assert.equal(params.get('utm_campaign'), campaign)
    assert.equal(params.get('utm_content'), placement)
  }
})

test('virtual files and inactive HAST attributes still get tagged', () => {
  const link = anchor({ download: false, dataNoUtm: undefined })
  transloaditUtm({ section: 'docs' })(link, {})
  assert.equal(
    new URL(link.properties.href).searchParams.get('utm_content'),
    'docs',
  )
})

test('tags resolved reference links without changing images, code, downloads or opt-outs', () => {
  const link = anchor()
  const untouched = [
    { type: 'element', tagName: 'img', properties: { src: origin } },
    { type: 'element', tagName: 'pre', children: [anchor()] },
    { type: 'element', tagName: 'code', children: [anchor()] },
    anchor({ download: '' }),
    anchor({ dataNoUtm: true }),
    anchor({ 'data-no-utm': '' }),
  ]
  const before = structuredClone(untouched)
  transloaditUtm({ section: 'docs' })(
    { type: 'root', children: [link, ...untouched] },
    {
      path: '/site/docs/sources/companion-plugins/_google-own-credentials.mdx',
    },
  )
  assert.equal(
    new URL(link.properties.href).searchParams.get('utm_content'),
    'sources-companion-plugins-google-own-credentials',
  )
  assert.deepEqual(untouched, before)
})

test('only rewrites literal MDX anchor and Link destinations', () => {
  const jsx = (name, key, value, ...attributes) => ({
    type: name === 'a' ? 'mdxJsxTextElement' : 'mdxJsxFlowElement',
    name,
    attributes: [{ type: 'mdxJsxAttribute', name: key, value }, ...attributes],
  })
  const links = [
    jsx('a', 'href', origin),
    jsx('a', 'href', origin, {
      name: 'download',
      value: { type: 'mdxJsxAttributeValueExpression', value: 'false' },
    }),
    jsx('Link', 'to', origin),
    jsx('Link', 'href', origin),
  ]
  const untouched = [
    jsx('Link', 'to', { type: 'mdxJsxAttributeValueExpression', value: 'url' }),
    jsx('a', 'href', origin, { name: 'data-no-utm', value: null }),
    jsx('Link', 'to', origin, { name: 'download', value: 'asset' }),
    jsx('a', 'href', origin, {
      name: 'download',
      value: { type: 'mdxJsxAttributeValueExpression', value: 'dynamic' },
    }),
    jsx('Card', 'href', origin),
    jsx('a', 'title', origin),
  ]
  const before = structuredClone(untouched)
  transloaditUtm({ section: 'blog' })(
    { type: 'root', children: [...links, ...untouched] },
    { path: 'C:\\website\\blog\\2024-07-10-uppy-4.0.md' },
  )
  for (const link of links) {
    assert.equal(
      link.attributes[0].value,
      `${origin}/?utm_source=uppy&utm_medium=referral&utm_campaign=uppy-blog&utm_content=2024-07-10-uppy-4-0`,
    )
  }
  assert.deepEqual(untouched, before)
})

test('the HTML check accepts intentional exclusions but catches tracking on downloads and opt-outs', () => {
  const html = `<a href="${origin}/one.pdf">PDF</a>
    <a href="${origin}/?download">Download</a>
    <a href="${origin}/?utm_source=partner">Partner</a>
    <a href="${origin}/docs/">Docs</a>`
  assert.deepEqual(
    Array.from(outboundLinks(html), (url) => url.pathname),
    ['/docs/'],
  )
  for (const attr of ['download', 'data-no-utm']) {
    assert.throws(() =>
      Array.from(
        outboundLinks(`<a ${attr} href="${origin}/?utm_source=uppy">`),
      ),
    )
  }
})

function* outboundLinks(html) {
  for (const [tag] of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = /\shref=["'](https?:\/\/[^"']+)["']/i.exec(tag)?.[1]
    if (!href) continue
    const url = new URL(htmlToText(href))
    if (url.hostname !== 'transloadit.com') continue
    const optedOut = /\s(?:download|data-no-utm)(?=[\s=>])/i.test(tag)
    const params = url.searchParams
    if (optedOut || transloaditUrl.isAsset(url)) {
      assert.notEqual(params.get('utm_source'), 'uppy', url.href)
      continue
    }
    if (
      !params.has('utm_source', 'uppy') &&
      !params.get('utm_campaign')?.startsWith('uppy-') &&
      Array.from(params.keys()).some((key) => /^utm_/i.test(key))
    )
      continue
    yield url
  }
}

describe('built Transloadit links', {
  skip: !fs.existsSync(buildDir) && 'run `yarn build` first',
}, () => {
  const read = (file) => fs.readFileSync(path.join(buildDir, file), 'utf8')

  test('every page tags outbound anchors, never other hosts, JSON-LD, code or llms.txt', () => {
    for (const file of fs.readdirSync(buildDir, { recursive: true })) {
      if (!file.endsWith('.html')) continue
      const html = read(file)
      assert.doesNotMatch(
        html,
        /https?:\/\/(?:[\w-]+\.)+transloadit\.com\b[^\s"'<>]*utm_\w+=/i,
        file,
      )
      for (const [block, tag] of html.matchAll(
        /<(pre|code|script)\b[^>]*>[\s\S]*?<\/\1>/gi,
      )) {
        if (tag === 'script' && !block.includes('application/ld+json')) continue
        assert.doesNotMatch(htmlToText(block), /[?&]utm_\w+=/i, file)
      }
      for (const url of outboundLinks(html)) {
        const params = url.searchParams
        const context = `${file}: ${url}`
        assert.deepEqual(params.getAll('utm_source'), ['uppy'], context)
        assert.deepEqual(params.getAll('utm_medium'), ['referral'], context)
        assert.match(
          params.get('utm_campaign'),
          /^uppy-(navbar|footer|home|docs|blog|privacy|pages)$/,
          context,
        )
        assert.match(params.get('utm_content'), /^[a-z0-9-]{1,255}$/, context)
        if (
          /^uppy-(docs|blog)$/.test(params.get('utm_campaign')) &&
          /^\/pricing\/?$/.test(url.pathname)
        ) {
          assert.match(params.get('utm_content'), /(?:^|-)pricing$/, context)
        }
      }
    }
    assert.doesNotMatch(read('llms.txt'), /[?&]utm_\w+=/i)
  })

  test('key placements keep their specific campaign, content and destination', () => {
    const expectLink = (page, section, placement, destination = '/') => {
      const links = Array.from(outboundLinks(read(page)))
      assert.ok(
        links.some(
          (url) =>
            url.pathname + url.hash === destination &&
            url.searchParams.get('utm_campaign') === `uppy-${section}` &&
            url.searchParams.get('utm_content') === placement,
        ),
        `${page}: missing ${placement} → ${destination}`,
      )
    }

    expectLink('index.html', 'navbar', 'navbar-logo')
    expectLink(
      'index.html',
      'navbar',
      'navbar-support',
      '/open-source/support/',
    )
    expectLink('index.html', 'footer', 'footer-brand')
    expectLink('index.html', 'footer', 'footer-file-processing')
    expectLink(
      'index.html',
      'footer',
      'footer-support',
      '/open-source/support/',
    )
    expectLink('index.html', 'home', 'home-hero')
    expectLink('index.html', 'home', 'home-handoff')
    expectLink('index.html', 'home', 'home-made-by')
    expectLink(
      'docs/companion/index.html',
      'docs',
      'companion-pricing',
      '/pricing/',
    )
    expectLink(
      'docs/transloadit/index.html',
      'docs',
      'uploader-transloadit-pricing',
      '/pricing/',
    )
    expectLink(
      'docs/transloadit/index.html',
      'docs',
      'uploader-transloadit',
      '/docs/api/#assembly-status-response',
    )
    expectLink(
      'blog/uppy-4.0/index.html',
      'blog',
      '2024-07-10-uppy-4-0',
      '/docs/topics/templates/',
    )
    expectLink(
      'privacy-policy/index.html',
      'privacy',
      'privacy-policy',
      '/legal/privacy/',
    )
  })
})
