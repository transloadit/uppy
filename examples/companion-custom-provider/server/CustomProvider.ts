import type { ProviderListResponse } from '@uppy/companion'

import { Readable } from 'node:stream'

const BASE_URL = 'https://api.unsplash.com'

interface UserSession {
  accessToken: string
}

async function unsplash(path: string, accessToken: string) {
  const resp = await fetch(`${BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!resp.ok) {
    throw new Error(
      `Erroneous HTTP response (${resp.status} ${resp.statusText})`,
    )
  }
  return resp.json() as Promise<any>
}

function adaptData(items: any[]) {
  const data: ProviderListResponse = {
    username: null,
    items: [],
    nextPagePath: null,
  }

  for (const item of items) {
    const isFolder = !!item.published_at
    data.items.push({
      isFolder,
      icon: isFolder ? item.cover_photo.urls.thumb : item.urls.thumb,
      name: item.title || item.description,
      mimeType: isFolder ? null : 'image/jpeg',
      id: item.id,
      thumbnail: isFolder ? item.cover_photo.urls.thumb : item.urls.thumb,
      requestPath: item.id,
      modifiedDate: item.updated_at,
      size: null,
    })
  }

  return data
}

/**
 * an example of a custom provider module. It implements @uppy/companion's Provider interface
 */
export default class MyCustomProvider {
  // The key of this provider's OAuth config in Grant.
  static oauthProvider = 'myunsplash'

  // Called after the OAuth callback; Unsplash needs nothing beyond the token.
  static grantDynamicToUserSession() {
    return {}
  }

  async list({
    providerUserSession: { accessToken },
    directory,
  }: {
    providerUserSession: UserSession
    directory?: string | undefined
  }) {
    const path = directory ? `/${encodeURIComponent(directory)}/photos` : ''
    return adaptData(await unsplash(`/collections${path}`, accessToken))
  }

  async download({
    id,
    providerUserSession: { accessToken },
  }: {
    id: string
    providerUserSession: UserSession
  }) {
    // Unsplash asks apps to fetch the file through this endpoint, which
    // answers with the URL of the image itself.
    const { url } = await unsplash(
      `/photos/${encodeURIComponent(id)}/download`,
      accessToken,
    )
    const resp = await fetch(url)
    if (!resp.ok || !resp.body) {
      throw new Error(
        `Erroneous HTTP response (${resp.status} ${resp.statusText})`,
      )
    }

    const contentLength = Number.parseInt(
      resp.headers.get('content-length') ?? '',
      10,
    )
    const size =
      !Number.isNaN(contentLength) && contentLength >= 0
        ? contentLength
        : undefined

    return { stream: Readable.fromWeb(resp.body), size }
  }

  // Companion calls this when download() returned no size.
  size() {
    return undefined
  }

  // Unsplash has no token revocation endpoint, so Uppy points the user to
  // the page where they can remove the app's access themselves.
  logout() {
    return {
      revoked: false,
      manual_revoke_url: 'https://unsplash.com/oauth/authorized_applications',
    }
  }
}
