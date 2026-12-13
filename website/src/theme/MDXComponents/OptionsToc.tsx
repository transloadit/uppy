import type { ReactNode } from 'react'

import { useDoc } from '@docusaurus/plugin-content-docs/client'
import { useState } from 'react'

type Entry = { id: string; value: string; children: Entry[] }

// The option name is a heading's first inline code; Companion headings follow
// it with env var names (`secret` `COMPANION_SECRET`) that only add noise here.
const optionName = (html: string) =>
  (html.match(/<code>(.*?)<\/code>/)?.[1] ?? html).replace(/<[^>]*>/g, '')

const Links = ({ entries }: { entries: Entry[] }) => (
  <ul>
    {entries.map((entry) => (
      <li key={entry.id}>
        <a href={`#${entry.id}`}>{optionName(entry.value)}</a>
        {entry.children.length > 0 && <Links entries={entry.children} />}
      </li>
    ))}
  </ul>
)

/**
 * Inserted into every `### Options` section by `src/remark/options-toc.cjs`.
 * Lists the h4 options, with their h5 sub-options, that follow the heading
 * `heading` up to the next h3 or h2, taken from the page TOC so options from
 * imported partials are included. `exclude` holds the ids of options in a
 * collapsed `<details>` block.
 */
export default function OptionsToc({
  heading,
  exclude = '',
}: {
  heading: string
  exclude?: string
}): ReactNode {
  const { toc } = useDoc()
  const [open, setOpen] = useState(false)

  const excluded = new Set(exclude.split(' '))
  const start = toc.findIndex((item) => item.id === heading)
  const end = toc.findIndex((item, i) => i > start && item.level <= 3)
  const options: Entry[] = []
  for (const item of toc.slice(start + 1, end === -1 ? undefined : end)) {
    if (excluded.has(item.id)) continue
    const entry: Entry = { id: item.id, value: item.value, children: [] }
    if (item.level === 4) options.push(entry)
    else if (item.level === 5) options.at(-1)?.children.push(entry)
  }

  if (start === -1 || options.length === 0) return null
  const label = `${options.length} options`
  return (
    <nav
      className={`options-index${open ? ' options-index--open' : ''}`}
      aria-label="Options on this page"
    >
      {/* On phones the list is one long column, so there it starts folded
          behind the button; wider screens show the label and the list. */}
      <p className="options-index__count">{label}</p>
      <button
        type="button"
        className="clean-btn options-index__count options-index__toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      <div className="options-index__list">
        <Links entries={options} />
      </div>
    </nav>
  )
}
