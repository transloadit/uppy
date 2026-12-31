import { fetchWithNetworkError } from '@uppy/core/utils'

const TRANSLOADIT_HOST =
  /^https?:\/\/(?:[\w-]+\.)*transloadit\.com(?:[:/?#]|$)/i

/**
 * Transloadit's own hosts answer API calls directly, so a redirect there is
 * an error. Browsers do not reveal where a redirect goes, so other addresses (a
 * custom `service` or a proxy, which may redirect on its own host) keep the
 * default behaviour.
 */
export default function fetchTransloadit(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return fetchWithNetworkError(
    url,
    TRANSLOADIT_HOST.test(url) ? { ...init, redirect: 'error' } : init,
  )
}
