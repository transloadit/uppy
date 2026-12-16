import type { ClientModule } from '@docusaurus/types'

// A heading inside a collapsed <details> (the Uppy file properties on the Core
// page) is hidden, so a link to it, from the TOC or from another page, went
// nowhere. Open the block the way a reader would, by clicking its summary,
// then scroll to the heading once the block has finished opening.
function openDetailsFor(hash: string) {
  let id: string
  try {
    id = decodeURIComponent(hash.slice(1))
  } catch {
    return // a malformed fragment such as `#%` points at nothing
  }
  const target = id ? document.getElementById(id) : null
  const details = target?.closest('details[data-collapsed="true"]')
  const summary = details?.querySelector(':scope > summary')
  if (
    !(
      target &&
      details instanceof HTMLElement &&
      summary instanceof HTMLElement
    )
  ) {
    return
  }

  const scroll = () => {
    details.removeEventListener('transitionend', onTransitionEnd)
    clearTimeout(timer)
    // The reader may have followed another link while the block opened.
    if (location.hash === hash) target.scrollIntoView()
  }
  // Only the height transition counts: the summary's arrow ends sooner.
  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName === 'height') scroll()
  }
  details.addEventListener('transitionend', onTransitionEnd)
  const timer = setTimeout(scroll, 2000) // in case no transition runs
  summary.click()
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => openDetailsFor(location.hash))
  // A link to the fragment already in the URL fires neither hashchange nor a
  // route update, so a block the reader closed again would stay closed.
  document.addEventListener('click', (event) => {
    const link =
      event.target instanceof Element && event.target.closest('a[href^="#"]')
    if (link instanceof HTMLAnchorElement && link.hash === location.hash) {
      openDetailsFor(link.hash)
    }
  })
}

const clientModule: ClientModule = {
  onRouteDidUpdate({ location }) {
    openDetailsFor(location.hash)
  },
}

export default clientModule
