const sections = new Set([
  'navbar',
  'footer',
  'home',
  'docs',
  'blog',
  'pages',
  'privacy',
])
const assetPath =
  /\.(?:aac|avi|avif|css|csv|flac|gif|gz|ico|jpe?g|json|m4[av]|m?js|mkv|mov|mp[34]|ogg|pdf|png|svg|tar|tgz|ttf|txt|wav|webm|webp|woff2?|xml|zip)$/i

function isAsset(url) {
  return (
    assetPath.test(url.pathname) ||
    /^\/(?:assets|downloads?|static)(?:\/|$)/i.test(url.pathname) ||
    url.searchParams.has('download')
  )
}

module.exports = function transloaditUrl(href, section, placement) {
  if (
    typeof href !== 'string' ||
    !/^https?:\/\/[^/]/i.test(href) ||
    /[\s\\]/.test(href)
  ) {
    return href
  }

  let url
  try {
    url = new URL(href)
  } catch {
    return href
  }

  if (
    url.hostname !== 'transloadit.com' ||
    url.port ||
    url.username ||
    url.password ||
    isAsset(url) ||
    Array.from(url.searchParams.keys()).some((key) => /^utm_/i.test(key))
  ) {
    return href
  }

  if (!sections.has(section) || !placement) {
    throw new Error('Expected a known Uppy section and a placement')
  }

  const pricing =
    (section === 'docs' || section === 'blog') &&
    /^\/pricing\/?$/.test(url.pathname) &&
    placement !== 'pricing'
  const base = pricing ? placement.replace(/-pricing$/, '') : placement
  const suffix = pricing ? '-pricing' : ''
  const tags = new URLSearchParams({
    utm_source: 'uppy',
    utm_medium: 'referral',
    utm_campaign: `uppy-${section}`,
    utm_content:
      Array.from(base)
        .slice(0, 255 - suffix.length)
        .join('') + suffix,
  })
  url.search = url.search ? `${url.search}&${tags}` : `?${tags}`
  return url.href
}

module.exports.isAsset = isAsset
