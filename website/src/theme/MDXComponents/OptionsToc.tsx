import type { ReactNode } from 'react'

import { useDoc } from '@docusaurus/plugin-content-docs/client'

// The option name is a heading's first inline code; Companion headings follow
// it with env var names (`secret` `COMPANION_SECRET`) that only add noise here.
const optionName = (html: string) =>
  (html.match(/<code>(.*?)<\/code>/)?.[1] ?? html).replace(/<[^>]*>/g, '')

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
  return (
    <nav className="options-index" aria-label="Options on this page">
      <p className="options-index__count">{options.length} options</p>
      <ul className="options-index__list">
        {options.map((option) => (
          <li key={option.id}>
            <a href={`#${option.id}`}>{optionName(option.value)}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
