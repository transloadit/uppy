import { trackPlausibleEvent, transloaditClickProps } from '../utils/plausible'

function trackClick(event: MouseEvent) {
  if (event.defaultPrevented) return
  if (event.button !== (event.type === 'click' ? 0 : 1)) return

  const link =
    event.target instanceof Element ? event.target.closest('a[href]') : null
  if (
    !(link instanceof HTMLAnchorElement) ||
    link.hasAttribute('download') ||
    link.hasAttribute('data-no-utm')
  )
    return

  const props = transloaditClickProps(link.href)
  if (props) trackPlausibleEvent('Transloadit Click', props)
}

if (typeof window !== 'undefined') {
  document.addEventListener('click', trackClick)
  document.addEventListener('auxclick', trackClick)
}
