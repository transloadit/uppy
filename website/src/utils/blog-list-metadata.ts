export interface BlogListPageMetadataInput {
  readonly blogTitle: string
  readonly blogDescription: string
  readonly permalink: string
  readonly page: number
  readonly totalPages: number
}

export interface FormattedBlogListMetadata {
  readonly title: string
  readonly description: string
  readonly heading: string
}

/**
 * Produce distinct metadata for paginated blog index pages (`/blog/page/2/`,
 * etc.) so crawlers do not see duplicate titles, meta descriptions, or H1s
 * across every page of the blog index.
 */
export function formatBlogListMetadata(
  metadata: BlogListPageMetadataInput,
  siteTitle: string,
): FormattedBlogListMetadata {
  const { blogDescription, blogTitle, page, totalPages, permalink } = metadata
  const isBlogOnlyMode = permalink === '/'
  const baseTitle = isBlogOnlyMode ? siteTitle : blogTitle

  if (page > 1) {
    const pageSuffix = `Page ${page}`
    const descriptionSuffix =
      totalPages > 1 ? `Page ${page} of ${totalPages}` : pageSuffix
    return {
      title: `${baseTitle} — ${pageSuffix}`,
      description: blogDescription
        ? `${blogDescription} (${descriptionSuffix})`
        : descriptionSuffix,
      heading: `${blogTitle} — ${pageSuffix}`,
    }
  }

  return {
    title: baseTitle,
    description: blogDescription,
    heading: blogTitle,
  }
}
