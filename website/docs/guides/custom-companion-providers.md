---
sidebar_position: 14
description: Build custom Companion remote file providers with OAuth, simple auth, or API-key auth using a server-side provider class and client-side Uppy plugin.
---

# Custom Companion providers

[Companion](/docs/companion) ships with providers for services such as Google
Drive, Dropbox and Unsplash. To import files from a service it does not support,
you write a custom provider. It has two halves:

- a **server-side provider class**, which Companion calls to list, download and
  log out of the service;
- a **client-side Uppy plugin**, which shows the files in the Dashboard and
  talks to Companion.

Providers come in three kinds, depending on how the user gets access:

- **OAuth**: the user signs in to the service in a popup (Google Drive, Box).
- **Simple auth**: the user fills in a form, such as a server URL, and Companion
  turns it into a session (WebDAV).
- **No user auth**: Companion uses one API key you configure, and the user
  searches instead of browsing an account (Unsplash).

The
[`companion-custom-provider` example](https://github.com/transloadit/uppy/tree/main/examples/companion-custom-provider)
is a working OAuth provider for Unsplash collections. This guide explains its
parts and the options it leaves out.

:::note

Custom providers are classes, so you can’t add them through the standalone
server’s JSON or environment configuration. Pass them in code: to
`companion.app()` when you run Companion as
[Express middleware](/docs/companion#express-middleware-mode), or to the
`@uppy/companion/standalone` factory, which takes the same options.

:::

## Server side

### Register the provider

Pass your class in the [`customProviders`](/docs/companion#customproviders)
option. The key (`myunsplash` below) is the **provider name**: it becomes part
of Companion’s routes (`/myunsplash/list`, `/myunsplash/get/:id`, and so on),
and the client plugin must use the same name.

```js
import * as companion from '@uppy/companion'

import MyCustomProvider from './CustomProvider.js'

const { app: companionApp } = companion.app({
  // ...your other Companion options
  customProviders: {
    myunsplash: {
      module: MyCustomProvider,
      // Grant configuration for the OAuth provider
      config: {
        authorize_url: 'https://unsplash.com/oauth/authorize',
        access_url: 'https://unsplash.com/oauth/token',
        oauth: 2,
        key: process.env.COMPANION_UNSPLASH_KEY,
        secret: process.env.COMPANION_UNSPLASH_SECRET,
        scope: ['public'],
      },
    },
  },
})
```

Companion handles OAuth with [Grant](https://github.com/simov/grant). For a
provider with a static `oauthProvider`, `config` becomes the Grant configuration
stored under that `oauthProvider` name: `authorize_url`, `access_url`, `oauth`
(`2`; see below for OAuth 1), `key`, `secret`, `scope`, `custom_params` and any other
[Grant option](https://github.com/simov/grant#configuration). If
`oauthProvider` is a name Grant already knows (see Grant’s list of supported
providers), Grant fills in the URLs and you only need `key` and `secret`.
Companion sets `callback`, `transport` and `state` itself.

Companion keeps only the `access_token` and `refresh_token` of the OAuth
response. An OAuth 1 provider that signs its API calls with the token secret
(`access_secret`) can’t list files after sign-in, so stick to OAuth 2 services.

In TypeScript, `module` is typed as Companion’s internal `Provider` class, which
`@uppy/companion` doesn’t export, so assigning your own class needs a
`// @ts-expect-error` comment above `module`, as in the example. It works at
runtime.

The redirect URI you register with the OAuth app at the service depends on
where the key and secret are:

- **In `config`, as above:** Grant’s own redirect URI,
  `{server.protocol}://{server.host}{server.path}/connect/{oauthProvider}/callback`.
  For the example on `localhost:3020` without a `server.path`, that is
  `http://localhost:3020/connect/myunsplash/callback`.
- **In [`providerOptions`](/docs/companion#provideroptions) under the provider
  name** (`providerOptions: { myunsplash: { key, secret } }`, where
  `refreshToken()` reads them too): Companion uses its own redirect route, the
  same as for built-in providers,
  `{server.protocol}://{server.host}{server.path}/{providerName}/redirect`, for
  example `http://localhost:3020/myunsplash/redirect`.

:::caution

With the key and secret only in `config`, Companion does not add `server.path`
(or `server.implicitPath`) to the final callback, so OAuth sign-in ends in a 404
when Companion runs under a path. Put them in `providerOptions` in that case.

:::

### The provider class

Companion creates one instance of your class per request, with
`{ providerName, allowLocalUrls, secret, providerGrantConfig }`, then calls the
method for the route. The built-in providers extend an internal base class with
the defaults below; `@uppy/companion` does not export it, so a custom provider
declares what it needs itself. Every instance method may return a value or a
promise; `grantDynamicToUserSession` must return its object synchronously.

Static members:

| Member                                        | Required                  | Purpose                                                                                                                         |
| --------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `oauthProvider`                               | For OAuth providers       | Name of the Grant configuration. A non-empty string makes this an OAuth provider.                                               |
| `grantDynamicToUserSession({ grantDynamic })` | For OAuth providers       | Called after the OAuth callback. Return extra fields to store in the session next to `accessToken` and `refreshToken`, or `{}`. |
| `hasSimpleAuth`                               | For simple-auth providers | Set to `true` to enable the `/simple-auth` route and `simpleAuth()`.                                                            |
| `authStateExpiry`                             | No                        | Lifetime in seconds of the session token Companion gives the browser. Defaults to 24 hours; required with simple auth if the session has an `exp`.                                     |

Instance methods. Each gets the session in `providerUserSession`: for OAuth
providers that is `{ accessToken, refreshToken }` plus what
`grantDynamicToUserSession` returned.

| Method                                                                | Required                                  | Returns                                                                                                                                  |
| --------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `list({ providerUserSession, directory, query, companion })`          | Yes                                       | A [list response](#list-response). `directory` is the `requestPath` of the folder, or `undefined` for the root.                          |
| `download({ id, providerUserSession, query, companion })`             | Yes                                       | `{ stream, size }`: a Node.js `Readable` with the file contents and its size in bytes, or `undefined`. `id` is the file’s `requestPath`. |
| `size({ id, providerUserSession, query })`                            | Yes, if `download()` can return no `size` | The size in bytes, or `undefined` if unknown.                                                                                            |
| `logout({ providerUserSession, companion })`                          | For OAuth providers                       | `{ revoked }`: whether the token was revoked. When it is `false`, add `manual_revoke_url`: Uppy shows it to the user.                       |
| `refreshToken({ refreshToken, clientId, clientSecret, redirectUri })` | If the client sets `supportsRefreshToken` | `{ accessToken }`                                                                                                                        |
| `simpleAuth({ requestBody, companion })`                              | For simple-auth providers                 | The session object, stored in the token and passed back as `providerUserSession`.                                                        |
| `search({ providerUserSession, query, companion })`                   | If the client sets `supportsSearch`       | A list response for `query.q`, searched from `query.path` if set.                                                                        |
| `thumbnail({ id, providerUserSession })`                              | No                                        | `{ stream, contentType }`, served at `/:providerName/thumbnail/:id` for OAuth providers that set `this.needsCookieAuth = true` in the constructor.                                                 |

Companion first takes the size from `download()`. Only if that is missing (or
0) does it call `size()`; return `undefined` when you cannot know it. Uploads
without a size work with XHR and S3 destinations. For a Tus destination, either
set `streamingUpload: false`, so Companion downloads the file to disk first and
measures it, or keep streaming and set `tusDeferredUploadLength: true` with a
Tus server that supports deferred length (tusd does). Otherwise the upload fails.
If `download()` throws after it opened a stream, destroy the stream so its
connection is not leaked.

To make Companion answer with a useful status instead of a 500, throw the
errors from `companion.errors`:

- `new ProviderAuthError()` when the token is no longer valid: the client asks the
  user to sign in again.
- `new ProviderUserError({ message })` for errors the user should see; the message
  is shown as is.
- `new ProviderApiError(message, statusCode)` for other errors from the service’s
  API.

### List response

`list()` and `search()` return the object below. Uppy follows `nextPagePath`
only for folder listings: for `search()` it shows the first page, so return all
results there or as many as you want shown. Uppy also rebuilds the folder tree
from each search result’s `requestPath`, so there it must be the item’s full
path from the root, `/`-separated and URL-encoded (`%2Fphotos%2Fcat.jpg`),
which `list()` then receives, decoded, as `directory` for folders.

```js
{
  // Shown as the account name. Use null if there is none.
  username: 'johndoe',
  items: [
    {
      isFolder: false,
      id: 'uniqueitemid',
      name: 'myfile.jpg',
      // URL-safe; passed back as `directory` (folders) or `id` (files)
      requestPath: 'uniqueitemid',
      icon: 'https://example.com/fileicon.jpg',
      // files only:
      mimeType: 'image/jpeg',
      thumbnail: 'https://example.com/thumbnail.jpg',
      size: 278940,
      // ISO 8601
      modifiedDate: '2020-06-29T19:59:58Z',
    },
  ],
  // list() only: if the listing is paginated, the path to the next page, which
  // comes back as `directory` plus query parameters. Otherwise null.
  nextPagePath: 'folder-id?cursor=abc',
}
```

### Providers without OAuth

**API key.** Leave out `oauthProvider` and configure the key under the provider
name in `providerOptions`:

```js
companion.app({
  providerOptions: { mysearch: { key: process.env.MYSEARCH_KEY } },
  customProviders: { mysearch: { module: MySearchProvider, config: {} } },
})
```

Companion answers 501 if the key is missing, and otherwise passes it to every
method as `providerUserSession.accessToken`. The client calls `list()` with the
search term in `query.q`.

**Simple auth.** Set `static hasSimpleAuth = true` and implement
`simpleAuth({ requestBody })`: check what the user submitted, throw
`ProviderUserError` if it is wrong, and return the session object. If it has an
`exp` (Unix seconds), the session token expires then at the latest; in that case
also set `static authStateExpiry`, or the sign-in fails. The built-in
[WebDAV provider](https://github.com/transloadit/uppy/tree/main/packages/@uppy/companion/src/server/provider/webdav)
and its [client plugin](https://github.com/transloadit/uppy/tree/main/packages/@uppy/webdav/src)
are a complete example.

## Client side

The client plugin is a `UIPlugin` that creates a request client for Companion
and a view to browse the files. The example’s
[`MyCustomProvider.tsx`](https://github.com/transloadit/uppy/blob/main/examples/companion-custom-provider/client/MyCustomProvider.tsx)
is a complete plugin; this is its core:

```js
import { UIPlugin } from '@uppy/core'
import { defaultStorage, Provider } from '@uppy/core/companion-client'
import { ProviderViews } from '@uppy/core/provider-views'

export default class MyCustomProvider extends UIPlugin {
  constructor(uppy, opts) {
    super(uppy, opts)
    this.id = this.opts.id || 'MyCustomProvider'
    this.type = 'acquirer'
    this.title = 'MyUnsplash'
    this.storage = this.opts.storage || defaultStorage
    this.files = []
    this.rootFolderId = null
    this.provider = new Provider(uppy, {
      companionUrl: this.opts.companionUrl,
      companionHeaders: this.opts.companionHeaders,
      companionCookiesRule: this.opts.companionCookiesRule,
      // must match the key in Companion's `customProviders`
      provider: 'myunsplash',
      pluginId: this.id,
    })
  }

  install() {
    this.view = new ProviderViews(this, { provider: this.provider })
    if (this.opts.target) this.mount(this.opts.target, this)
  }

  uninstall() {
    this.view.tearDown()
    this.unmount()
  }

  render(state) {
    return this.view.render(state)
  }
}
```

Give the plugin an `icon()` that returns a Preact element to show it in the
Dashboard. Then add it like any other provider plugin:

```js
uppy
  .use(MyCustomProvider, { companionUrl: 'https://companion.example.com' })
  .use(Dashboard, {
    inline: true,
    target: 'body',
    plugins: ['MyCustomProvider'],
  })
```

[`RemoteSources`](/docs/remote-sources) only installs the built-in providers,
so add yours with its own `uppy.use()`.

Options that match the server side:

- `Provider`’s `supportsRefreshToken: true` makes the client call
  `/refresh-token` when Companion reports an expired token. Implement
  `refreshToken()` for it. Companion reads the `clientId` and `clientSecret` it
  passes from [`providerOptions`](/docs/companion#provideroptions) under your
  provider’s name, not from `customProviders`, so set `key` and `secret` there
  too. That changes the redirect URI to register, as described under
  [Register the provider](#register-the-provider).
- `ProviderViews`’ `supportsSearch: true` searches through `search()` on the
  server instead of filtering the current folder in the browser.
- For a simple-auth provider, `ProviderViews`’ `renderAuthForm` renders the
  form, and the client needs a `Provider` subclass whose `login()` calls
  `loginSimpleAuth()` (the default `login()` starts OAuth) and whose `logout()`
  removes the token and returns `{ ok: true, revoked: true }`; Uppy reads `ok`
  to reset the view. The form data you pass to the `onAuth` argument
  reaches `simpleAuth()` as `requestBody.form`. The
  [WebDAV plugin](https://github.com/transloadit/uppy/blob/main/packages/@uppy/webdav/src/Webdav.tsx)
  shows both.
- For a provider without user auth, use `SearchProvider` and
  `SearchProviderViews` instead of `Provider` and `ProviderViews`, as the
  [Unsplash plugin](https://github.com/transloadit/uppy/blob/main/packages/@uppy/unsplash/src/Unsplash.tsx)
  does. Its list responses use `nextPageQuery`, the query for the next page, instead
  of `nextPagePath`.
