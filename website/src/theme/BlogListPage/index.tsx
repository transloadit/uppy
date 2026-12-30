import type { Props } from '@theme/BlogListPage'
import type { ReactNode } from 'react'

import {
  HtmlClassNameProvider,
  PageMetadata,
  ThemeClassNames,
} from '@docusaurus/theme-common'
import useDocusaurusContext from '@docusaurus/useDocusaurusContext'
import BlogLayout from '@theme/BlogLayout'
import BlogListPageStructuredData from '@theme/BlogListPage/StructuredData'
import BlogListPaginator from '@theme/BlogListPaginator'
import BlogPostItems from '@theme/BlogPostItems'
import Heading from '@theme/Heading'
import SearchMetadata from '@theme/SearchMetadata'
import clsx from 'clsx'

import { formatBlogListMetadata } from '../../utils/blog-list-metadata'
import styles from './index.module.css'

/**
 * Upstream's BlogListPage renders no h1 — the post titles are h2s and nothing
 * heads the page, so a screen reader landing here gets a list of articles with
 * no statement of what the list is, and heading navigation has nothing to jump
 * to. It also reuses the exact same title and meta description across every
 * paginated `/blog/page/N/` page. This copy adds the visually hidden h1 inside
 * BlogLayout's `<main>` (which a wrapper cannot reach) and gives paginated
 * listing pages distinct titles, descriptions, headings, and structured data.
 *
 * Kept visually hidden: the redesign heads this page with the post list itself,
 * and a visible title would be a design change rather than an access fix.
 *
 * If a Docusaurus upgrade changes BlogListPage, re-sync this file against
 * node_modules/@docusaurus/theme-classic/lib/theme/BlogListPage/index.js.
 */
function BlogListPageMetadata(props: Props): ReactNode {
  const { metadata } = props
  const {
    siteConfig: { title: siteTitle },
  } = useDocusaurusContext()
  const { title, description } = formatBlogListMetadata(metadata, siteTitle)
  return (
    <>
      <PageMetadata title={title} description={description} />
      <SearchMetadata tag="blog_posts_list" />
    </>
  )
}

function BlogListPageContent(props: Props): ReactNode {
  const { metadata, items, sidebar } = props
  const {
    siteConfig: { title: siteTitle },
  } = useDocusaurusContext()
  const { heading } = formatBlogListMetadata(metadata, siteTitle)
  return (
    <BlogLayout sidebar={sidebar}>
      <Heading as="h1" className={styles.srOnly}>
        {heading}
      </Heading>
      <BlogPostItems items={items} />
      <BlogListPaginator metadata={metadata} />
    </BlogLayout>
  )
}

export default function BlogListPage(props: Props): ReactNode {
  const {
    siteConfig: { title: siteTitle },
  } = useDocusaurusContext()
  const { heading, description } = formatBlogListMetadata(
    props.metadata,
    siteTitle,
  )
  const structuredDataProps: Props = {
    ...props,
    metadata: {
      ...props.metadata,
      blogTitle: heading,
      blogDescription: description,
    },
  }
  return (
    <HtmlClassNameProvider
      className={clsx(
        ThemeClassNames.wrapper.blogPages,
        ThemeClassNames.page.blogListPage,
      )}
    >
      <BlogListPageMetadata {...props} />
      <BlogListPageStructuredData {...structuredDataProps} />
      <BlogListPageContent {...props} />
    </HtmlClassNameProvider>
  )
}
