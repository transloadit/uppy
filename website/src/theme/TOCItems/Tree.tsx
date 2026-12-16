import type { Props } from '@theme/TOCItems/Tree'
import type { ReactNode } from 'react'

import Link from '@docusaurus/Link'
import { useLocation } from '@docusaurus/router'
import { htmlToText } from '@site/src/utils/html-to-text'
import { memo, useEffect, useState } from 'react'

type Heading = Props['toc'][number]

const contains = (headings: readonly Heading[], id: string): boolean =>
  headings.some((h) => h.id === id || contains(h.children, id))

// Swizzled from @docusaurus/theme-classic. The TOC goes down to h4 so every
// option is listed, which makes long pages fill the sidebar; this collapses
// the h4 entries under their h3 (Options, Methods, Events) behind a toggle.
function TOCItemTree({
  toc,
  className,
  linkClassName,
  isChild,
}: Props): ReactNode {
  if (!toc.length) return null
  return (
    <ul className={isChild ? undefined : className}>
      {toc.map((heading) =>
        heading.level === 3 && heading.children.length > 0 ? (
          <TOCGroup
            key={heading.id}
            heading={heading}
            className={className}
            linkClassName={linkClassName}
          />
        ) : (
          <li key={heading.id}>
            <HeadingLink heading={heading} linkClassName={linkClassName} />
            <TOCItemTree
              isChild
              toc={heading.children}
              className={className}
              linkClassName={linkClassName}
            />
          </li>
        ),
      )}
    </ul>
  )
}

function TOCGroup({
  heading,
  className,
  linkClassName,
}: {
  heading: Heading
  className?: string
  linkClassName?: string | null
}) {
  const [open, setOpen] = useState(false)
  const { hash } = useLocation()

  // Open the group when the URL points at one of its entries, at any level,
  // so a deep link to an option shows where it is.
  useEffect(() => {
    try {
      if (contains(heading.children, decodeURIComponent(hash.slice(1)))) {
        setOpen(true)
      }
    } catch {
      // a malformed fragment such as `#%` points at nothing
    }
  }, [hash, heading.children])

  const label = htmlToText(heading.value)
  return (
    <li className="toc-group">
      <div className="toc-group__row">
        <HeadingLink
          heading={heading}
          linkClassName={linkClassName}
          onClick={() => setOpen(true)}
        />
        <button
          type="button"
          className="clean-btn toc-group__toggle"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} ${label} entries`}
          onClick={() => setOpen(!open)}
        />
      </div>
      {/* Closed entries stay rendered (hidden) so Docusaurus can still mark
          the one being read as active; the CSS then highlights the group. */}
      <div hidden={!open}>
        <TOCItemTree
          isChild
          toc={heading.children}
          className={className}
          linkClassName={linkClassName}
        />
      </div>
    </li>
  )
}

function HeadingLink({
  heading,
  linkClassName,
  onClick,
}: {
  heading: Heading
  linkClassName?: string | null
  onClick?: () => void
}) {
  return (
    <Link
      to={`#${heading.id}`}
      className={linkClassName ?? undefined}
      onClick={onClick}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: heading HTML comes from our own docs at build time, as in Docusaurus's original
      dangerouslySetInnerHTML={{ __html: heading.value }}
    />
  )
}

// Memo only the tree root is enough
export default memo(TOCItemTree)
