import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'

import { formatBlogListMetadata } from '../src/utils/blog-list-metadata.ts'
import { htmlToText } from '../src/utils/html-to-text.ts'

const buildDir = path.resolve(import.meta.dirname, '../build')

test('formatBlogListMetadata keeps page 1 unnumbered', () => {
  assert.deepEqual(
    formatBlogListMetadata(
      {
        blogTitle: 'Blog',
        blogDescription: 'Release notes and updates.',
        permalink: '/blog/',
        page: 1,
        totalPages: 9,
      },
      'Uppy',
    ),
    {
      title: 'Blog',
      description: 'Release notes and updates.',
      heading: 'Blog',
    },
  )
})

test('formatBlogListMetadata disambiguates paginated blog list pages', () => {
  assert.deepEqual(
    formatBlogListMetadata(
      {
        blogTitle: 'Blog',
        blogDescription: 'Release notes and updates.',
        permalink: '/blog/page/2/',
        page: 2,
        totalPages: 9,
      },
      'Uppy',
    ),
    {
      title: 'Blog — Page 2',
      description: 'Release notes and updates. (Page 2 of 9)',
      heading: 'Blog — Page 2',
    },
  )
})

test('formatBlogListMetadata respects blog-only mode and empty descriptions', () => {
  assert.deepEqual(
    formatBlogListMetadata(
      {
        blogTitle: 'Blog',
        blogDescription: '',
        permalink: '/',
        page: 1,
        totalPages: 1,
      },
      'Uppy',
    ),
    {
      title: 'Uppy',
      description: '',
      heading: 'Blog',
    },
  )

  assert.deepEqual(
    formatBlogListMetadata(
      {
        blogTitle: 'Blog',
        blogDescription: '',
        permalink: '/page/3/',
        page: 3,
        totalPages: 1,
      },
      'Uppy',
    ),
    {
      title: 'Blog — Page 3',
      description: 'Page 3',
      heading: 'Blog — Page 3',
    },
  )
})

const extractTitle = (html) => {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  return match ? htmlToText(match[1]).trim() : ''
}

const extractMetaDescription = (html) => {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\bname=["']description["']/i.test(tag)) continue
    const content = /\bcontent=(["'])([\s\S]*?)\1/i.exec(tag)?.[2]
    if (content !== undefined) return htmlToText(content).trim()
  }
  return ''
}

const extractH1 = (html) => {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  return match ? htmlToText(match[1]).trim() : ''
}

const extractBlogStructuredData = (html) => {
  for (const [, raw] of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    const parsed = JSON.parse(raw)
    if (parsed?.['@type'] === 'Blog') return parsed
  }
  return null
}

describe('built blog pagination metadata and broken link fixes', {
  skip: !fs.existsSync(buildDir) && 'run `yarn build` first',
}, () => {
  const read = (file) => fs.readFileSync(path.join(buildDir, file), 'utf8')

  test('blog index and every paginated blog page have unique titles, descriptions, and h1s', () => {
    const blogPageRoot = path.join(buildDir, 'blog', 'page')
    const pageNumbers = fs
      .readdirSync(blogPageRoot)
      .filter((entry) => /^\d+$/.test(entry))
      .map((entry) => Number.parseInt(entry, 10))
      .sort((a, b) => a - b)

    assert.ok(
      pageNumbers.length >= 2,
      'expected at least two paginated blog pages in build output',
    )

    const pages = [
      { label: '/blog/', file: 'blog/index.html', page: 1 },
      ...pageNumbers.map((page) => ({
        label: `/blog/page/${page}/`,
        file: `blog/page/${page}/index.html`,
        page,
      })),
    ]

    const titles = new Map()
    const descriptions = new Map()
    const headings = new Map()

    for (const entry of pages) {
      const html = read(entry.file)
      const title = extractTitle(html)
      const description = extractMetaDescription(html)
      const heading = extractH1(html)
      const structuredData = extractBlogStructuredData(html)

      assert.ok(title.length > 0, `${entry.label}: missing <title>`)
      assert.ok(
        description.length > 20,
        `${entry.label}: meta description too short (${description})`,
      )
      assert.notEqual(
        description,
        'Blog',
        `${entry.label}: still has default generic description`,
      )
      assert.ok(heading.length > 0, `${entry.label}: missing <h1>`)
      assert.ok(structuredData, `${entry.label}: missing Blog JSON-LD`)
      assert.equal(
        structuredData.headline,
        heading,
        `${entry.label}: Blog JSON-LD headline should match <h1>`,
      )
      assert.equal(
        structuredData.description,
        description,
        `${entry.label}: Blog JSON-LD description should match meta description`,
      )

      if (entry.page > 1) {
        assert.match(title, new RegExp(`Page ${entry.page}`), entry.label)
        assert.match(
          description,
          new RegExp(`Page ${entry.page} of `),
          entry.label,
        )
        assert.match(heading, new RegExp(`Page ${entry.page}`), entry.label)
      }

      assert.equal(
        titles.has(title),
        false,
        `duplicate <title> "${title}" on ${entry.label} and ${titles.get(title)}`,
      )
      assert.equal(
        descriptions.has(description),
        false,
        `duplicate meta description "${description}" on ${entry.label} and ${descriptions.get(description)}`,
      )
      assert.equal(
        headings.has(heading),
        false,
        `duplicate <h1> "${heading}" on ${entry.label} and ${headings.get(heading)}`,
      )

      titles.set(title, entry.label)
      descriptions.set(description, entry.label)
      headings.set(heading, entry.label)
    }
  })

  test('0.24 blog post no longer links to dead /examples/transloadit/ and legacy URL redirects', () => {
    const postHtml = read('blog/2018/04/0.24/index.html')
    assert.doesNotMatch(postHtml, /\/examples\/transloadit\//)
    assert.match(
      postHtml,
      /https:\/\/uppy\.io\/docs\/guides\/uppy-transloadit\//,
    )

    const redirectHtml = read('examples/transloadit/index.html')
    assert.match(redirectHtml, /\/docs\/guides\/uppy-transloadit/)
  })
})
