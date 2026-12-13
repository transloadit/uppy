import type { ClientModule } from '@docusaurus/types'

// A heading inside a collapsed <details> (Transloadit's deprecated options) is
// hidden, so a link to it, from the TOC or from another page, went nowhere.
// Open the block the way a reader would, by clicking its summary, then scroll.
function openDetailsFor(hash: string) {
  if (!hash) return
  const target = document.getElementById(decodeURIComponent(hash.slice(1)))
  const details = target?.closest('details[data-collapsed="true"]')
  const summary = details?.querySelector(':scope > summary')
  if (!(target && summary instanceof HTMLElement)) return
  // The content's layout only settles when the open animation ends, so scroll
  // then, or after two seconds if no transition runs.
  let done = false
  const scroll = () => {
    if (done) return
    done = true
    target.scrollIntoView()
  }
  // Only the height transition counts: the summary's arrow ends sooner.
  summary.parentElement?.addEventListener('transitionend', (event) => {
    if (event.propertyName === 'height') scroll()
  })
  setTimeout(scroll, 2000)
  summary.click()
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => openDetailsFor(location.hash))
}

const clientModule: ClientModule = {
  onRouteDidUpdate({ location }) {
    openDetailsFor(location.hash)
  },
}

export default clientModule
