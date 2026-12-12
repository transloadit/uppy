import type { ReactNode } from 'react'

import { useDoc } from '@docusaurus/plugin-content-docs/client'
import TOCInline from '@theme/TOCInline'

/**
 * Inserted under every `### Options` heading by `src/remark/options-toc.cjs`.
 * Lists the h4 options that follow the heading `heading`, up to the next h3 or
 * h2, taken from the page TOC so options from imported partials are included.
 */
export default function OptionsToc({
  heading,
}: {
  heading: string
}): ReactNode {
  const { toc } = useDoc()
  const start = toc.findIndex((item) => item.id === heading)
  const end = toc.findIndex((item, i) => i > start && item.level <= 3)
  const options = toc
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((item) => item.level === 4)

  if (start === -1 || options.length === 0) return null
  return <TOCInline toc={options} minHeadingLevel={4} maxHeadingLevel={4} />
}
