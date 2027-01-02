# @uppy/companion

## 7.4.1

### Patch Changes

- f19f90a: @uppy/companion: hide more query values in the access log

## 7.4.0

### Minor Changes

- a06c93d: Standalone Companion can read its JSON configuration from the `COMPANION_CONFIG_JSON` environment variable or from a file named in `COMPANION_CONFIG_FILE`, besides `--config`/`-c`. An invalid configuration, both inline JSON and a file, or `--config` without a path is now an error, and `--config=path` is now read too. A list in the JSON configuration (such as `uploadUrls`, `corsOrigins` or `server.validHosts`) now replaces the one from the environment instead of being merged with it item by item, which could keep entries the configuration meant to remove.

### Patch Changes

- 5f83fab: Handle restored S3 multipart uploads whose `uploadId` no longer exists (`NoSuchUpload`):
  
  - `@uppy/companion`: return `404` with `code: 'NoSuchUpload'` instead of `500` when S3 rejects `ListParts`, `CompleteMultipartUpload` or `AbortMultipartUpload` with `NoSuchUpload`.
  - `@uppy/aws-s3`: when `ListParts` fails with `NoSuchUpload`, clear the stale `s3Multipart` state, reset progress and start a new multipart upload instead of failing on every retry. Depending on key generation (`generateObjectKey`, custom signer, or Companion `getKey`), the replacement upload may use a new key (leaving an already-completed object as a duplicate) or overwrite the existing key. In Companion mode this needs the updated `@uppy/companion`.
  - `@uppy/aws-s3`: `upload-progress`, `s3-multipart:part-uploaded`, `upload-success` and `upload-error` now pass the current file object instead of the one captured when the upload started, so event listeners see up-to-date `file.s3Multipart`.
  - `@uppy/aws-s3`: S3 XML error responses are now also parsed when the content type has parameters (`application/xml; charset=utf-8`) or is `text/xml`, so the error code in the body (such as `NoSuchUpload`) is read.
- 109f7df: Companion validates the destination hostname on each tus request and supplies the tus transport with connection options from the same WHATWG URL.
  
  Keep WebDAV imports responsive when a server sends long XML declarations, fragmented responses or verbose error messages. Companion’s protected HTTPS connections no longer support servers that offer only finite-field DHE cipher suites.
- eec137f: A `POST /connect/:provider` request without a body now answers 400 instead of 500, and a custom provider whose Grant config sets `dynamic: true` no longer fails every login with 500. At startup, Companion now makes every `dynamic` in the Grant config, including those of its `overrides`, a list of fields without `state` and `nonce`, so Grant always keeps its own random CSRF `state` and OIDC `nonce`: `dynamic: true` or any other value that isn't a list becomes `[]`, `state` and `nonce` are dropped from a list, and Companion warns about each change. Every failed login (a rejected OAuth callback, or send-token refusing the client's origin) now answers the same way: a login socket that subscribes late still receives the error (but a failure never replaces a successful login that is still waiting for its socket), Uppy clients that wait for a `postMessage` get an error page that reports the failure, and newer clients get a page that closes the login window. send-token refusing an origin outside the customer-defined allowed origins now answers 403 instead of passing the request on to the host app's routes.
- fd20917: Fix URL and Google Photos Picker imports from servers that reject requests for JSON. When a remote server rejects a URL metadata request, `/url/meta` now reports its HTTP status in `statusCode`, like `/url/get`.
- cfb08ac: When Redis does not answer, storing and publishing an OAuth login result each give up after five seconds, also when `redisOptions.commandTimeout` is longer. If the result cannot be published, the login popup shows an error and closes itself, Uppy reports the login as cancelled, and the user can sign in again.
- b4d6c9f: Refreshing an OAuth token now uses the same credentials and redirect URI as the login: the keys from the credentials endpoint (`credentialsURL` / `COMPANION_*_KEYS_ENDPOINT`) instead of the configured defaults, and the `transloadit_gateway` redirect URI when the credentials name one. Before, providers that check the redirect URI on refresh, such as OneDrive, could fail to refresh.
- 3a46153: Return HTTP 502 with `URL_CANNOT_CONNECT` when `/url/get` or `/url/meta` cannot reach the file server.

## 7.3.0

### Minor Changes

- c7cd222: Tighten the OAuth flow:
  
  - OAuth `/connect` requests with a `Content-Encoding` other than `identity` are rejected with 415, also when the host app already inflated the body.
  - Grant input is limited to 32 flat string fields and 8 KiB. Requests to start a login accept only `state` and the provider's configured `dynamic` fields. When a callback is rejected, the waiting Uppy client is told right away.
  - OAuth app credentials fetched through `credentialsURL` can no longer be overridden through the query string.
  - The OAuth callback and `send-token` pages only answer browser navigations, not `fetch()`.
  - `send-token` checks the origin saved at login against the current `corsOrigins`, and tells a waiting Uppy client when it refuses. An `Access-Control-Allow-Origin` header the host app set is only saved as the origin when `corsOrigins` allows it.
  - Cookie-authenticated thumbnails refuse credentialed cross-origin fetches. Ordinary `<img>` loads keep working.
  - An `uppyAuthToken` query parameter is only accepted by `send-token`.
  - With `COMPANION_PROTOCOL=https`, the standalone server's session cookie is `SameSite=Lax` and `Secure` whenever the request is seen as HTTPS, including through `X-Forwarded-Proto`. `COMPANION_COOKIE_DOMAIN` is still applied.
  - The standalone server no longer stores sessions for requests that never write to them.
- 6305714: Add `providerOptions[provider].scope` to replace the OAuth scopes Companion requests from a provider, for example to ask OneDrive for `Files.Read` instead of `Files.Read.All`, and `providerOptions[provider].customParams` to add parameters to its authorization URL, for example Dropbox `force_reapprove` so users can switch accounts. Dropbox scopes are now sent space-separated, as Dropbox expects.
- eeef179: Pass on a tus destination's JSON answer to the upload's last request in the `success` payload, so `upload-success` gets it as `response.body`, as with multipart uploads. Answers without a body, or with one that is not JSON, are left out as before.

### Patch Changes

- 84e6a16: Keep the login result when the login socket closes while Companion is still subscribing to it, instead of consuming the result and failing to send it.
- 9c267e3: Box: the next page of a folder listing now stays in that folder, instead of listing the root folder, and a folder whose size is an exact multiple of the page size no longer asks for an extra, empty page. Google Drive exports downloaded through their export link, and Facebook, Unsplash (including its download-attribution request) and Zoom downloads, now honour `allowLocalUrls` like every other download. These downloads now also use the protected client's timeouts (30 s until the response starts; up to 10 minutes for Google Drive exports, which Google converts before answering) and, when `allowLocalUrls` is off, resolve hostnames through DNS servers instead of `dns.lookup`.
- 1ccf981: Fix OAuth logins when `corsOrigins` is a function. Companion saved the function's answer (such as `true` or a list of origins) as the login's origin instead of the client's origin, so `send-token` refused the login unless the function answered with that exact origin string. It now saves the client's origin whenever the function allows it.
- 7a14de2: Requests to the remote credentials endpoint (`credentialsURL` / `COMPANION_*_KEYS_ENDPOINT`) send `Accept: application/json` again.
- cafed78: Upgrade Got to version 16 while preserving streamed multipart uploads and Google Drive pagination. A failed multipart upload now logs the destination's status code instead of Got's error message, which names the full URL including any presigned query.
- 4f9407d: Logged data can no longer drive the terminal or hide other records: its escape sequences (such as colour codes) are dropped, and other control characters are shown escaped (e.g. `\u0007`). Tabs and the logger's own colours are kept. A multi-line message (such as an error stack) is logged one line per record, each with the usual prefix, up to 200 lines.
- eaa3b7b: Return 400 instead of 500 when `/url/meta`, `/url/get` or the S3 multipart endpoints receive a request without a JSON body (Express 5 leaves `req.body` undefined).
- ef938ce: @uppy/companion: make silent and swallowed error paths observable.
  
  - The remote OAuth credentials handler (`getCredentialsOverrideMiddleware`) now
    logs the error and responds with a 424 when the credentials service fails or
    sends credentials Companion cannot use (a misconfigured Template Credential,
    or a bad `transloadit_gateway`), and with a 500 for any other error, instead
    of sending the "Could not fetch credentials" page with a default 200 status.
  - The Redis pub/sub emitter recovers when Redis comes back, also when it was
    down at startup: it no longer waits on a single connection attempt, and
    ioredis reconnects and re-subscribes on its own. A failed connection, publish
    or subscribe fails the call that caused it, including imports waiting for
    their socket, once ioredis gives up on the command (`maxRetriesPerRequest`:
    about 10 seconds with its default options). With `maxRetriesPerRequest: null`
    commands never fail, and such an import ends with the
    `clientSocketConnectTimeout` (60 seconds by default) instead. A failed `on()`
    no longer leaves its listener behind. A message on a subscribed channel that
    is not a JSON array is now logged and dropped instead of failing every import
    waiting to start, and no longer cancels a `once()` subscription. A failed
    connect is logged with the reason for each address. Logs carry only error
    names, codes and messages and the start of a token, never Redis command
    arguments, request headers or message bodies.
  - Failing to abort a tus upload (on pause or cancel) and failing to delete a
    temp file are now logged instead of being swallowed or left unhandled.
- 2320675: - Google Drive: list shared drives one page per request instead of all of them at once (in the root listing, more shared drives now arrive with "load more"), and escape the folder ID in the Drive query.
  - Box and OneDrive: validate the folder path before any request starts.
  - S3 provider: downloads use their own HTTP client, so imports waiting to be read can't use up the connections needed for browsing and other requests.
  - S3 multipart: reject empty object keys, keys over 1024 bytes and upload IDs over 2048 characters before signing, and stop when S3 returns an invalid or non-advancing part-listing cursor.
  - Thumbnails: release the provider's stream when the browser has already gone.
- 6d3dece: Bound the work a single client can queue in Companion. An upload socket is now closed when it has more than 16 actions pending or sends malformed JSON, and the standalone server answers with 429 once a connection has 100 HTTP requests pending. Redis messages are dispatched through one pattern listener, and a failed Redis command no longer crashes the process when nothing listens for its error. Standalone 500 responses no longer include the raw error or its message, in development as well as production.
- aee4e71: The S3 upload endpoints validate their request input with zod schemas. The single-part signing endpoint now rejects part numbers that aren't a whole number from 1 to 10000 (e.g. `20000` or `5abc`), as its error message and the batch endpoint already said. The complete endpoint likewise rejects parts whose `PartNumber` isn't a whole number from 1 to 10000.
- 145fca4: Drop seven small dependencies: `express-interceptor`, `helmet`, `node-schedule`, `cookie-parser`, `serialize-javascript`, `escape-goat` and `escape-string-regexp`. Companion now sets the same four security headers itself, runs the daily clean-up job at 23:00 with a timer, and parses cookies with the `cookie` package that Express already uses, so cookie values always stay strings (no `j:` JSON cookies) and `req.signedCookies` is no longer set. The grant error interceptor is removed: grant 5 never sends the response body it rewrote. `shouldInterceptGrantError` is deprecated but still exported.
- ab5d8e4: Companion cleans up failed and cancelled transfers more reliably:
  
  - Source streams are destroyed on every exit, and a stalled transfer is abandoned. A multipart or S3 upload request that makes no progress for 10 minutes is stopped; for S3 the limit grows with `chunkSize`, since S3 reports progress only per stored part.
  - An abandoned or cancelled multipart upload request is aborted, and so is an S3 multipart upload (a file that fits in a single S3 part may still be stored).
  - Downloads and uploads refuse an upstream protocol upgrade.
  - A pause and resume no longer start a tus upload again while it is still running, and cancelling no longer deletes a tus upload Companion didn't create.
  - When resuming a tus upload, the server's offset and length are checked against the file.
  - With a fixed `Authorization` header, credentials in the tus or upload URL are dropped.
  - URL imports, URL metadata lookups and Google Picker downloads ask for uncompressed responses, and fail if the server compresses them anyway instead of decompressing them.
  - Upload requests no longer forward client method-override headers.
- 4567a78: Return 400 instead of 500 when `/webdav/simple-auth` gets a body without a `form` object, or a WebDAV URL that is missing, blank, not an `http(s)` URL, or one Companion can't build a WebDAV client from (such as one with a bad percent escape), and don't log it as a provider failure. A bad URL is reported with the new `WEBDAV_INVALID_URL` code, which Uppy shows with the translatable `webdavInvalidUrl` string ("Enter a valid WebDAV URL") instead of a raw server message.
- ee3f6bf: Stop logging the WebDAV URL when a request to a WebDAV server fails. A failed connection (refused, DNS, TLS) or a URL with `user:pass@` produced an error quoting the full URL, which can itself be the credential; the log now shows only its origin (scheme, host and port). The login error is also mapped like every other WebDAV error, so a rejected login returns 401 (and other server errors 424/502) instead of 500.
- 43f9fb2: When the WebDAV server rejects a login (401), for example a wrong share password, Companion now reports it with the new `WEBDAV_LOGIN_FAILED` code, which Uppy shows with the translatable `webdavLoginFailed` string ("The WebDAV server rejected the login. Check the URL and password"). Before, Companion answered 401, which Uppy treats as "not logged in" and handles by showing the login form again without any message.
- bcb232b: WebDAV: support ownCloud Infinite Scale (oCIS) public share links. When a `/s/<token>` link isn't served at the Nextcloud/ownCloud 10 endpoint (`/public.php/webdav/`), Companion now tries oCIS's `/dav/public-files/<token>` once while connecting, and remembers which one worked for the session.
- 93e2775: Companion now checks WebDAV folder listings before parsing them, and rejects responses with very deep nesting, too many elements or attributes, or a DTD. It asks WebDAV servers for uncompressed listings and caps a listing at 5 MiB, and it rejects WebDAV URLs deeper than 32 folders.
- 0ada2c6: Fix the Dashboard crashing with "Partial tree not complete" when a Dropbox search
  matched items that aren't mounted in the user's Dropbox (e.g. shared folders that
  weren't added), which have no path. Companion now leaves such items out, since they
  can't be browsed or addressed by path, instead of sending the request path
  `undefined`. The search view also now uses the ids it gave the results in its tree,
  so such a request path from an older Companion no longer breaks rendering.
- da42c64: Box and Dropbox: report an unknown file size as unknown instead of `0` (Box) or `NaN` (Dropbox).

## 7.2.4

### Patch Changes

- 1bbf04c: List Zoom recording files that come without an `id`, such as closed captions, and the meetings that only have those. Validate Zoom responses against the documented shape so a missing or unexpected optional field no longer hides a recording, and list each meeting of a year once, in the right year, outside UTC.

## 7.2.3

### Patch Changes

- 51f1692: The errors for `accessKeyId`/`secretAccessKey` in the S3 options no longer point at `providerOptions.s3`. The same check runs for the top-level `s3` upload option and for the S3 providers, so the messages now name only the `key` and `secret` options.
- 50e109d: Transloadit Storage: native moves now include the request's method and path in their signed params, as the Transloadit API requires for Storage requests.
- 0c9f2c5: Fix empty Zoom year folders by accepting meeting responses without the recording-file-only `meeting_id` field.
- b0a41c9: Time out remote provider credential requests after 10 seconds and stop following redirects from the configured credentials endpoint (`credentialsURL` / `COMPANION_*_KEYS_ENDPOINT`). If your endpoint URL redirects (for example http → https), configure the final URL; a redirect now fails, and Companion logs the redirect target.

## 7.2.2

### Patch Changes

- 214e648: Fix multipart form-data uploads (the default for XHR uploads through Companion) sending an empty or truncated file (missing its first bytes) and reporting success when `maxFileSize` is set in streaming upload mode, a regression in 7.2.1. The stream that counts bytes against `maxFileSize` started flowing before the form-data body read it, so those bytes were lost.

## 7.2.1

### Patch Changes

- 7a58ac6: Security: close several ways an anonymous client could crash or stall the Companion process. WebSocket messages are capped at 1 KiB; WebDAV listing and stat responses are capped at 5 MiB (larger listings are rejected), list item ids come from the server's paths, and a refused or failing WebDAV download rejects instead of crashing; URL imports follow redirects themselves, drop `authorization`/`cookie` headers across origins, no longer buffer (or proxy to the client) error bodies, and no longer retry one-shot PUT uploads; request bodies with `Content-Encoding` are rejected with 415 instead of being inflated; the standalone access log no longer re-parses malformed URLs.
- 7a58ac6: Hand each OAuth token only to the browser session whose OAuth flow produced it, and only once; logout now clears the whole OAuth session, and custom OAuth providers now always get Grant's state check, which they can no longer turn off. Resolve client-chosen host names with DNS queries instead of the shared libuv thread pool (unless `allowLocalUrls` is set), trim S3 folder names in linear time, and keep credentials endpoint error details out of responses. tus transfers that stay paused for 10-12 minutes, or whose source sends nothing for 2-4 minutes, are now abandoned with an upload error: a remote file paused for longer than that has to be retried instead of resumed. Waiting for the tus server to answer gets 10-12 minutes instead. The DNS queries go to the system's DNS servers as read at startup, and do not use `/etc/hosts` or search domains; a name gets up to 5 seconds, and once one address family has answered, the other gets 300 ms more.
- 7a58ac6: Security: harden how Companion stores and decodes the OAuth state when provider credentials come from a credentials endpoint that returns `origins`. Companion now ignores an `authCallbackToken` that is not a UUID, and posts the auth token to older Uppy clients (via `postMessage`) only to a state origin that is a plain `scheme://host[:port]` (a trailing slash is allowed).
- 7a58ac6: Security: client-supplied ids are percent-encoded in Box, OneDrive, Facebook and Unsplash API paths, so a crafted id can no longer redirect a provider call to a different endpoint. Abandoned thumbnail requests now destroy the provider stream (returning its socket to the pool), and `res.write` keeps its backpressure flag on every route because the grant error interceptor runs only on the OAuth callback path. A refused import, or one whose progress socket never connects, destroys its download instead of leaking the socket and decompressor. Requests to URL-import and WebDAV servers that accept the connection but never answer now time out. Log lines are capped at 10 000 characters and errors are logged without their request options (which carry the Authorization header and uploadHeaders). The standalone access log censors the OAuth `code` and `authCallbackToken` query values.
- 7a58ac6: Security: bound the work and memory the S3 upload endpoints spend on a client. `GET /s3/multipart/:uploadId/batch` signs at most 100 part numbers per request, and refuses part numbers that are not whole numbers from 1 to 10000. No current Uppy client uses this route; `@uppy/aws-s3-multipart` releases from 2021 and 2022 did, with batches no larger than their `limit` option (5 by default). Listing the parts of an upload stops, and cancels its S3 request, once the client has disconnected; each connection lists one upload at a time, starting the next listing only once the previous answer has been sent; and at most 4 listings longer than 1000 parts page through S3 at once (shorter listings never wait). If you set `s3.conditions`, check them before upgrading: multipart uploads that break them used to succeed and now fail. `s3.conditions` is now partly applied to multipart uploads: a Content-Type that the conditions refuse is rejected when the upload is created, and with a `content-length-range` condition Companion checks the total size of the parts on completion and aborts uploads outside the range. `/s3/sts` and uploads from providers and URLs still ignore `s3.conditions`.

  If you set a `content-length-range` condition: completing a multipart upload now lists its parts first, so Companion's AWS credentials need the `s3:ListMultipartUploadParts` permission (already needed to resume uploads, and listed in the `@uppy/aws-s3` docs). Without it, multipart uploads fail on completion. A `content-length-range` condition whose minimum and maximum aren't sizes with minimum <= maximum is now refused at startup.

- 7a58ac6: Security: the WebSocket routes now accept only UUID tokens, so a client can no longer subscribe to reserved emitter events or Redis patterns and receive other users' auth tokens or upload events. Upload error frames now carry only the error's `name` and `message`, and for a failed multipart upload the destination's answer in `extraData` (status, status text, body and headers), instead of the serialised error, which could include other users' request headers. Connection logs no longer print full tokens.
- 7a58ac6: `uploadHeaders` now always win over client-sent headers of the same name, whatever their case. With `maxFileSize` set, streaming uploads now fail with `maxFileSize exceeded` once the source sends more bytes than the limit, also when it announced no size or a smaller one. With `streamingUpload: false`, pausing a tus upload while Companion is still downloading the file no longer crashes the process; the upload waits for resume (or the 10 minute paused timeout) as a paused transfer does. A tus upload that is paused or canceled no longer sends further requests, so a cancel that races a resume can no longer create a new upload or crash the process. The daily clean-up job no longer deletes temp files that an upload in progress in the same process is still using; Companion processes that share one `filePath` still can't see each other's uploads, but a temp file deleted under an upload now fails that upload instead of crashing the process.
- 7a58ac6: Security: upload destinations are normalized before the `uploadUrls` check and the normalized URL is what Companion connects to, closing a mismatch between the allowlist parser and the client that connected; dot segments can no longer escape a path-anchored allowlist entry. Raw (`useFormData: false`) multipart uploads now fail when the source sends more or fewer bytes than its announced size, instead of letting surplus bytes be framed as a separate request on the keep-alive connection. tus upload URLs returned by the server and multipart redirect targets are re-checked against `uploadUrls`, and `Forwarded` / `X-Forwarded-*` client headers are no longer forwarded to the upload destination.
- f58058d: Allow various asynchronous interfaces and callbacks to be synchronous. Some methods that never awaited anything are no longer `async`; for example `Webcam#getVideo()` now returns its value directly.
- 1e70cc9: Report the file size for Google Picker (Drive) imports. Drive doesn't send a `Content-Length` for `alt=media` downloads, so Companion now falls back to the `size` from the file metadata, and the client shows the total and the percentage instead of "X of unknown".
- 0b66920: Retain OAuth callback results briefly so login succeeds when the callback arrives before the WebSocket subscription is ready.

## 7.2.0

### Minor Changes

- 86d6567: Allow the native Transloadit Storage provider to resolve Workspace credentials from API2 at runtime,
  using a server-only `credentialsSecret` instead of a static `workspaces` map. Existing static
  configurations remain supported. This avoids a Companion restart when enabling another Workspace.

### Patch Changes

- a94cf2c: Ship `@types/express` and `@types/cors` as dependencies, since they are referenced by the public type declarations.
- c0e17d5: Make the init option `s3.expires` optional.
- c0e17d5: Expose the `ProviderListResponse` type.
- a94cf2c: Fix the return type of `server()`. It was inferred as `import("express-serve-static-core").Express`, a transitive dependency that consumers can't always resolve; it is now explicitly typed as `Express` from `express`.
- c0e17d5: Export the `CompanionInitOptions` type.

## 7.1.1

### Patch Changes

- 452b52b: Reuse shared option and response types for all Companion provider methods. Some provider method types were widened to match the base `Provider` class:
  - `logout()` of Box, Dropbox, Facebook and S3 now returns `{ revoked: boolean }` instead of `{ revoked: true }`.
  - Zoom `deauthorizationCallback()` headers may now be `string | string[]`.
  - Zoom `list()` query is now the generic `Query` type instead of `{ cursor?: string | null }`.
  - WebDAV `thumbnail()` no longer declares its unused parameters.

- d85c649: Fix WebDAV provider bypassing SSRF protection: requests to private, loopback and link-local addresses are now blocked unless `allowLocalUrls` is enabled.

## 7.1.0

### Minor Changes

- 480e44c: **Experimental:** the S3 and Transloadit Storage providers' options and HTTP API (`/s3/*`,
  `/transloadit-storage/*`) will change incompatibly, also in minor releases. Companion logs a
  warning at startup when either is configured. The `{ code }` error bodies are not part of that:
  they are the stable way providers report user-facing errors.

  Add an S3 provider (`/s3/*`) for browsing and managing S3-compatible object storage (AWS S3,
  Cloudflare R2, MinIO, Transloadit Storage) from the Dashboard. It is configured under
  `providerOptions.s3` (`COMPANION_S3_PROVIDER_*`), with its own optional credentials, region and
  endpoint that fall back to the `s3` upload block, so browsing and uploading can use different
  accounts and buckets.

  The provider stays disabled until it is given one of two modes. Single-tenant: `bucket` (and
  optionally `prefix`) names the one bucket everybody browses, so Companion has to sit behind your own
  authentication. Multi-tenant: your server mints a short-lived storage grant per user after it
  authenticated them, naming the bucket, the prefix they may see and whether they may write, and
  Companion verifies it with `grantSecret` (HS256, several accepted so keys can be rotated) or
  `grantPublicKey` (asymmetric, so Companion can verify grants but not mint them). The two modes are
  exclusive: Companion refuses to start with both a grant key and `bucket`/`prefix`, or with neither. What the provider's credentials may reach at all
  belongs in an IAM or bucket policy; Companion only enforces the prefix a grant carries.

  Mutations — delete, rename/move a single file, and create folder — are exposed as
  `POST /:provider/mutate/{delete,move,create-folder}` and are refused unless the grant carries write
  scope. Moving a folder is orchestrated by the client, which walks the folder and moves its entries
  one by one.

  Single-file moves copy with `IfNoneMatch: *` and `CopySourceIfMatch`, and delete with `IfMatch`,
  so an endpoint that honours conditional requests never overwrites a destination or deletes a
  source that changed meanwhile (`s3Conflict`). User-facing failures are sent as `{ code }` (`S3_NOT_FOUND`, ...), which
  `@uppy/core` maps to the locale string it shows; `{ message }` stays for text forwarded verbatim
  from a provider's own API, which is all older Uppy versions read. Listings carry a `session` object (`bucket`, `prefix`, `canWrite`, `supportsMoveFolder`)
  so the client can hide write actions and resolve typed paths. Downloads must name the bucket the
  file was selected in (`?bucket=`), so a queued import cannot be read from a later session.

  A second provider, `transloadit-storage` (configured under `providerOptions['transloadit-storage']`
  with `apiEndpoint` and per-Workspace `workspaces` credentials, grants only), browses Transloadit
  Storage over S3 and moves files and whole folders through the native catalog API, preserving asset
  identity.

  Also changes how the webdav provider classifies a 401. Moving its error mapping into `mapProviderError` turned the old assign-then-overwrite into early returns, and because the `webdav` package sets both `status` and `response` on every non-2xx response the auth branch used to be dead code. A 401 while listing or downloading now surfaces as an auth error (HTTP 401) rather than a generic `ProviderApiError` (HTTP 424), so the client drops the session and re-prompts instead of showing a plain failure.

### Patch Changes

- 029694a: Refresh dependencies: `@aws-sdk/*` 3.1047.0 → 3.1134.0 (now requires `^3.1134.0`, fixing an unmet `@aws-sdk/lib-storage` peer dependency on `@aws-sdk/client-s3`), `ipaddr.js` 2.5.0, `serialize-javascript` 7.1.1, `ws` 8.21.3, `moment-timezone` 0.6.4, `morgan` 1.12.1 and `p-map` 7.0.8.
- 029694a: Unpin all dependencies. All dependencies now use caret ranges.

## 7.0.3

### Patch Changes

- 5cd9512: Ignore an empty (or whitespace-only) `transloadit_gateway` in fetched provider credentials again. Since 7.0.0 an empty string was passed to `new URL()`, which threw `Invalid URL` and turned every OAuth login using such credentials into a "Could not fetch credentials" page.
- 071d167: Requests naming an unknown provider (for example `/nonexistent/list/`, or `/instagram/list/` now that Instagram is gone) are answered with a 400 again instead of being left without a response. The provider middleware stopped calling `next()` on that path in the TypeScript port, so such requests hung until the client gave up.

## 7.0.2

### Patch Changes

- f3831a7: Match the `uploadUrls` and `server.validHosts` allowlists literally.

  **This is a security fix, and it changes behaviour: if any allowlist entry is
  written as a regular expression, it stops matching until you anchor it with
  `^`.** See the migration below. It ships as a patch so that the fix reaches
  everyone, but check your config before upgrading.

  String entries used to be compiled into regular expressions and matched
  anywhere in the value, so any destination that merely _contained_ an allowed
  URL passed validation — `uploadUrls` is the only gate in front of the upload
  leg, so this let a caller point Companion at an internal host
  ([#6480](https://github.com/transloadit/uppy/issues/6480)).

  A string entry is now compared literally: for `uploadUrls` the origin must be
  identical and the path must match at a path boundary (so an allowed endpoint
  still admits the upload id appended to it), and for `validHosts` the hostname
  must match exactly, case-insensitively.

  To keep matching with a pattern, pass a `RegExp` when configuring Companion
  programmatically. Standalone config can only hold strings, so an entry that
  starts with `^` is read as a pattern there — in `COMPANION_UPLOAD_URLS` and
  `COMPANION_DOMAINS`, or in the JSON config file:

  ```diff
  -COMPANION_UPLOAD_URLS="https://api2-(\w+)\.example\.com/files/"
  +COMPANION_UPLOAD_URLS="^https://api2-(\w+)\.example\.com/files/"

  -COMPANION_DOMAINS="(\w+).example.com"
  +COMPANION_DOMAINS="^(\w+)\.example\.com$"
  ```

  Patterns are matched as written, so anchor the tail end too where it matters:
  `^(\w+)\.example\.com` still matches `sub.example.com.evil.com`. Companion
  warns at startup about a `RegExp` with no `^`. A value that starts with `^` is
  not split on `,`, so combine several patterns with `|` rather than listing
  them.

  An entry left as an unanchored pattern is now a literal that matches nothing,
  and Companion cannot detect that — it is a valid URL or hostname as far as it
  can tell. It fails closed, so uploads and OAuth redirects break visibly rather
  than going somewhere unintended.

  Also: `validHosts` no longer matches a host carrying a port against an entry
  without one, and both options widen to `(string | RegExp)[]`.

## 7.0.1

### Patch Changes

- 2608196: Fix Unsplash downloads failing since `unsplash.com` was put behind bot
  protection. `download()` streamed `links.download`, which points at
  `unsplash.com/photos/{id}/download`, so the bot challenge page ended up being
  piped into the upload instead of the image.

  Companion now downloads the photo from the `url` returned by the
  `download_location` endpoint — the request it already made to increment the
  download count for attribution — which points at `images.unsplash.com` and is
  Unsplash's documented download path.

## 7.0.0

### Major Changes

- 2608241: Companion now requires Node.js 22 or newer (was Node.js 20).
- 12de077: Remove @uppy/instagram references from all the packages
- ad4050b: Send token using websocket instead of window.opener.
  Breaking in `@uppy/core` because it needs newest version of Companion in order to work.
  Breaking in `@uppy/companion` because `companion.socket()` now requires `companionOptions` to be passed as the second argument.
- d9d44ce: Upgrade to express 5 - Companion no longer works when used as a middleware with Express 4.

### Minor Changes

- 260811d: Add optional SSE-KMS support for S3 uploads in Companion

### Patch Changes

- c3c7cef: Bump shared runtime dependencies (preact, nanoid, lodash, classnames, shallow-equal, pretty-bytes, p-queue, tus-js-client, @transloadit/types @transloadit/prettier-bytes v1, is-mobile, exifr, compressorjs, rxjs, tslib). Also includes type-only fixes in `@uppy/companion`'s `jwt.ts` and `request.ts` to track `@types/jsonwebtoken` v9 and `@types/node`.
- 8c5814b: Upgrade runtime dependencies. Companion moves to `ws` 8.21.1, `morgan` 1.11.0,
  `helmet` 8.3.0, `ioredis` 5.11.1, `serialize-javascript` 7.0.7,
  `content-disposition` 2.0.1 and `p-map` 7.0.5. `@uppy/angular` moves to
  `zone.js` ~0.16.2, matching its Angular 21 peer range.
- 3b08374: Reduce companion redis key timeouts to 10 min - In theory this shouldn't affect users
- e99a17f: Port Companion to TypeScript. Not really a breaking change but there could be some unexpected breakage.

## 6.2.2

### Patch Changes

- 49db42d: Fix bug with 429 not returning JSON response with message
- 4652dc6: upgrade @aws-sdk/ deps in @uppy/companion

## 6.2.1

### Patch Changes

- 4817585: added icon to webdav provider, add css to truncate large file names

## 6.2.0

### Minor Changes

- 0c8dd19: New Companion option `uploadHeaders` which can be used to include a static set of headers with every request sent to all upload destinations.

## 6.1.1

### Patch Changes

- 6a60ee5: Reject request early instead of crashing on missing `filename` for /s3/multipart and /s3/params endpoints

## 6.1.0

### Minor Changes

- 5ba2c1c: Introduce the concept of server-side search and add support for it for the Dropbox provider. Previously, only client-side filtering in the currently viewed folder was possible, which was limiting. Now users using Companion with Dropbox can perform a search across their entire account.

## 6.0.2

### Patch Changes

- 7e5acf1: fix the server crashing due a malformed json in a websocket message
- 975317d: Removed "main" from package.json, since export maps serve as the contract for the public API.

## 6.0.1

### Patch Changes

- 49522ec: Remove preact/compat imports in favor of preact, preventing JSX type issues in certain setups.

## 6.0.0

### Major Changes

- c5b51f6: ### Export maps for all packages

  All packages now have export maps. This is a breaking change in two cases:
  1. The css imports have changed from `@uppy[package]/dist/styles.min.css` to `@uppy[package]/css/styles.min.css`
  2. You were importing something that wasn't exported from the root, for instance `@uppy/core/lib/foo.js`. You can now only import things we explicitly exported.

  #### Changed imports for `@uppy/react`, `@uppy/vue`, and `@uppy/svelte`

  Some components, like Dashboard, require a peer dependency to work but since all components were exported from a single file you were forced to install all peer dependencies. Even if you never imported, for instance, the status bar component.

  Every component that requires a peer dependency has now been moved to a subpath, such as `@uppy/react/dashboard`, so you only need to install the peer dependencies you need.

  **Example for `@uppy/react`:**

  **Before:**

  ```javascript
  import { Dashboard, StatusBar } from "@uppy/react";
  ```

  **Now:**

  ```javascript
  import Dashboard from "@uppy/react/dashboard";
  import StatusBar from "@uppy/react/status-bar";
  ```

- acdc683: Make Companion ESM-only. As of Node.js 20.19.0, you can require(esm) if you haven't transitioned yet.

## 5.9.0

### Minor Changes

- 0c24c5a: Add provider name to metadata for observability

### Patch Changes

- 0c24c5a: Make StreamableBlob spec compliant for Node.js 24+

## 5.8.0

Released: 2025-06-02
Included in: Uppy v4.17.0

- @uppy/companion: add max filename length env var (Freeman / #5763)
- @uppy/companion: fix cookie maxAge to milliseconds (zolotarov@brights.io / #5746)
- @uppy/companion: improve Zoom folder structure (Merlijn Vos / #5739)

## 5.7.0

Released: 2025-05-18
Included in: Uppy v4.16.0

- @uppy/companion: implement credentials param `transloadit_gateway` (Mikael Finstad / #5725)
- @uppy/companion: Fix AES key wear-out (Florian Maury / #5724)

## 5.6.0

Released: 2025-04-08
Included in: Uppy v4.14.0

- @uppy/companion: implement dropbox business teams (Mikael Finstad / #5708)

## 5.5.2

Released: 2025-02-25
Included in: Uppy v4.13.3

- @uppy/companion: log when tus uploaded size differs (Mikael Finstad / #5647)
- @uppy/companion: remove redundant HEAD request for file size (Mikael Finstad / #5648)

## 5.5.1

Released: 2025-01-22
Included in: Uppy v4.13.1

- @uppy/companion: unify http error responses (Mikael Finstad / #5595)

## 5.5.0

Released: 2025-01-15
Included in: Uppy v4.13.0

- @uppy/companion: fix forcePathStyle boolean conversion (Mikael Finstad / #5308)
- @uppy/companion: add COMPANION_TUS_DEFERRED_UPLOAD_LENGTH (Dominik Schmidt / #5561)

## 5.4.1

Released: 2025-01-08
Included in: Uppy v4.12.1

- @uppy/companion: upgrade express & express-session (Merlijn Vos / #5582)

## 5.4.0

Released: 2025-01-06
Included in: Uppy v4.10.0

- @uppy/companion: pass fetched origins to window.postMessage() (Merlijn Vos / #5529)

## 5.2.0

Released: 2024-12-05
Included in: Uppy v4.8.0

- @uppy/companion,@uppy/google-drive-picker,@uppy/google-photos-picker: Google Picker (Mikael Finstad / #5443)

## 5.1.4

Released: 2024-11-11
Included in: Uppy v4.7.0

- @uppy/companion: Enable CSRF protection in grant (OAuth2) (Mikael Finstad / #5504)

## 5.1.3

Released: 2024-10-31
Included in: Uppy v4.6.0

- docs,@uppy/companion: disallow corsOrigins "\*" (Mikael Finstad / #5496)

## 5.1.2

Released: 2024-10-15
Included in: Uppy v4.5.0

- @uppy/companion: Fix redis emitter (Mikael Finstad / #5474)

## 5.1.0

Released: 2024-08-29
Included in: Uppy v4.3.0

- @uppy/companion: do not use unsafe call to `JSON.stringify` (Antoine du Hamel / #5422)

## 5.0.5

Released: 2024-08-15
Included in: Uppy v4.1.1

- @uppy/companion: fix code for custom providers (Mikael Finstad / #5398)

## 5.0.3

Released: 2024-07-15
Included in: Uppy v4.0.3

- @uppy/companion: Improve error message when `window.opener == null` (Mikael Finstad / #5340)

## 5.0.1

Released: 2024-07-15
Included in: Uppy v4.0.1

- @uppy/companion: bump `ws` from 8.17.0 to 8.17.1 (dependabot[bot] / #5324)

## 5.0.0

Released: 2024-07-10
Included in: Uppy v4.0.0

- @uppy/companion: make streaming upload default to `true` (Mikael Finstad / #5315)
- @uppy/companion: remove `oauthOrigin` (Antoine du Hamel / #5311)
- @uppy/companion: do not list Node.js 20.12 as compatible (Antoine du Hamel / #5309)
- examples,@uppy/companion: Release: uppy@3.27.3 (github-actions[bot] / #5304)
- @uppy/companion: fix `TypeError` when parsing request (Antoine du Hamel / #5303)

## 5.0.0-beta.12

Released: 2024-07-02
Included in: Uppy v4.0.0-beta.14

- @uppy/companion: make `oauthOrigin` option required (Mikael Finstad / #5276)

## 5.0.0-beta.11

Released: 2024-06-27
Included in: Uppy v4.0.0-beta.13

- @uppy/companion: implement facebook app secret proof (Mikael Finstad / #5249)

## 5.0.0-beta.10

Released: 2024-06-18
Included in: Uppy v4.0.0-beta.12

- @uppy/companion: coalesce options `bucket` and `getKey` (Mikael Finstad / #5169)
- @uppy/companion: improve companion logging (Mikael Finstad / #5250)

## 5.0.0-beta.9

Released: 2024-06-04
Included in: Uppy v4.0.0-beta.10

- @uppy/companion: invert some internal boolean options (Mikael Finstad / #5198)
- @uppy/companion: rename `authProvider` to `oauthProvider` (Mikael Finstad / #5198)
- @uppy/companion: remove unused headers (Mikael Finstad / #5198)
- @uppy/companion: remove sanitizing of metadata (Mikael Finstad / #5198)
- @uppy/companion: remove `error.extraData` (Mikael Finstad / #5198)
- @uppy/companion: capitalize POST (Mikael Finstad / #5198)
- @uppy/companion: simplify code by using modern Node.js APIs (Mikael Finstad / #5198)
- @uppy/companion: rename `getExtraConfig` to `getExtraGrantConfig` (Mikael Finstad / #5198)
- @uppy/companion: change `COMPANION_ENABLE_URL_ENDPOINT` default (Mikael Finstad / #5198)
- @uppy/companion: change default value for Redis session prefix (Mikael Finstad / #5198)

## 5.0.0-beta.8

Released: 2024-05-23
Included in: Uppy v4.0.0-beta.9

- @uppy/companion: remove `chalk` from dependencies (Antoine du Hamel / #5178)

## 5.0.0-beta.7

Released: 2024-05-22
Included in: Uppy v4.0.0-beta.8

- @uppy/companion: encode `uploadId` (Mikael Finstad / #5168)
- @uppy/companion: bump `express-session` (Antoine du Hamel / #5177)
- @uppy/companion: remove dependency on `express-request-id` (Antoine du Hamel / #5176)
- @uppy/companion: bump prom to v15 (Antoine du Hamel / #5175)
- @uppy/companion: upgrade deps (Antoine du Hamel / #5119)

## 5.0.0-beta.6

Released: 2024-05-14
Included in: Uppy v4.0.0-beta.7

- @uppy/companion: switch from `node-redis` to `ioredis` (Dominik Schmidt / #4623)

## 5.0.0-beta.5

Released: 2024-05-03
Included in: Uppy v4.0.0-beta.5

- @uppy/companion: coerce `requestUrl` to a string (Antoine du Hamel / #5128)

## 5.0.0-beta.4

Released: 2024-04-29
Included in: Uppy v4.0.0-beta.4

- @uppy/companion: bump Node.js version support matrix (Antoine du Hamel / #5035)
- @uppy/companion,@uppy/file-input: Release: uppy@3.24.1 (github-actions[bot] / #5069)
- @uppy/companion: upgrade redis (Mikael Finstad / #5065)
- @uppy/companion: Bump express from 4.18.1 to 4.19.2 (dependabot[bot] / #5037)

## 5.0.0-beta.1

Released: 2024-03-28
Included in: Uppy v4.0.0-beta.1

- @uppy/companion: improve error msg (Mikael Finstad / #5010)
- @uppy/companion: crash if trying to set path to / (Mikael Finstad / #5003)

## 4.15.1

Released: 2024-07-03
Included in: Uppy v3.27.3

- @uppy/companion: fix `TypeError` when parsing request (Antoine du Hamel / #5303)

## 4.15.0

Released: 2024-07-02
Included in: Uppy v3.27.2

- @uppy/companion: add `s3.forcePathStyle` option (Nadeem Reinhardt / #5066)
- @uppy/companion: add `oauthOrigin` option (Antoine du Hamel / #5297)

## 4.14.0

Released: 2024-06-18
Included in: Uppy v3.27.0

- @uppy/google-photos: add plugin (Mikael Finstad / #5061)
- @uppy/companion: Bump ws from 8.8.1 to 8.17.1 (#5256)

## 4.13.3

Released: 2024-05-22
Included in: Uppy v3.25.4

- @uppy/companion: fix google drive gsuite export large size (Milan Nakum / #5144)
- @uppy/companion: handle ws `'error'` event (Mikael Finstad / #5167)

## 4.13.2

Released: 2024-05-03
Included in: Uppy v3.25.1

- @uppy/companion: coerce `requestUrl` to a string (Antoine du Hamel / #5128)

## 4.13.1

Released: 2024-04-10
Included in: Uppy v3.24.1

- @uppy/companion: upgrade redis (Mikael Finstad / #5065)
- @uppy/companion: Bump express from 4.18.1 to 4.19.2 (dependabot[bot] / #5037)

## 4.13.0

Released: 2024-03-27
Included in: Uppy v3.24.0

- @uppy/companion: improve error msg (Mikael Finstad / #5010)
- @uppy/companion: crash if trying to set path to / (Mikael Finstad / #5003)

## 4.12.1

Released: 2024-02-19
Included in: Uppy v3.22.0

- @uppy/companion: fix companion dns and allow redirects from http->https again (mikael finstad / #4895)
- @uppy/companion,@uppy/tus: bump `tus-js-client` version range (merlijn vos / #4848)

## 4.12.0

Released: 2023-12-12
Included in: Uppy v3.21.0

- @uppy/companion: fix double tus uploads (Mikael Finstad / #4816)
- @uppy/companion: fix accelerated endpoints for presigned POST (Mikael Finstad / #4817)
- @uppy/companion: fix `authProvider` property inconsistency (Mikael Finstad / #4672)
- @uppy/companion: send certain onedrive errors to the user (Mikael Finstad / #4671)
- @uppy/companion: Provider user sessions (Mikael Finstad / #4619)

## 4.11.0

Released: 2023-11-08
Included in: Uppy v3.19.0

- @uppy/companion: Companion+client stability fixes, error handling and retry (Mikael Finstad / #4734)
- @uppy/companion: add getBucket metadata argument (Mikael Finstad / #4770)

## 4.10.1

Released: 2023-10-23
Included in: Uppy v3.18.1

- @uppy/companion: Bump jsonwebtoken from 8.5.1 to 9.0.0 in /packages/@uppy/companion (dependabot[bot] / #4751)

## 4.10.0

Released: 2023-10-20
Included in: Uppy v3.18.0

- @uppy/companion: Bucket fn also remote files (Mikael Finstad / #4693)

## 4.9.1

Released: 2023-09-29
Included in: Uppy v3.17.0

- @uppy/companion: upgrade TS target (Mikael Finstad / #4670)
- @uppy/companion: use deferred length for tus streams (Mikael Finstad / #4697)
- @uppy/companion: fix instagram/facebook auth error regression (Mikael Finstad / #4692)
- @uppy/companion: add test endpoint for dynamic oauth creds (Mikael Finstad / #4667)
- @uppy/companion: fix edge case for pagination on root (Mikael Finstad / #4689)
- @uppy/companion: fix onedrive pagination (Mikael Finstad / #4686)

## 4.9.0

Released: 2023-09-18
Included in: Uppy v3.16.0

- @uppy/companion: add missing credentialsURL for box (Mikael Finstad / #4681)
- @uppy/companion: remove s3 endpoints if s3 disabled (Mikael Finstad / #4675)
- @uppy/companion: Onedrive refresh tokens (Mikael Finstad / #4655)
- @uppy/companion: catch "invalid initialization vector" instead of crashing (Mikael Finstad / #4661)

## 4.8.2

Released: 2023-09-05
Included in: Uppy v3.15.0

- @uppy/companion: refactor `getProtectedHttpAgent` to make TS happy (Antoine du Hamel / #4654)
- @uppy/companion: Alias "removeListener" as "off" in Redis emitter (Elliot Dickison / #4647)

## 4.8.1

Released: 2023-08-23
Included in: Uppy v3.14.1

- @uppy/companion: harden lint rules (Antoine du Hamel / #4641)

## 4.8.0

Released: 2023-08-15
Included in: Uppy v3.14.0

- @uppy/companion: Fix typos and add env vars to .env.example (Dominik Schmidt / #4624)
- @uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/companion,@uppy/transloadit,@uppy/xhr-upload: use uppercase HTTP method names (Antoine du Hamel / #4612)
- @uppy/companion: make CSRF protection helpers available to providers (Dominik Schmidt / #4554)
- @uppy/companion: fix Redis key default TTL (Subha Sarkar / #4607)
- @uppy/companion: Fix Uploader.js metadata normalisation (Subha Sarkar / #4608)
- @uppy/companion: Unify redis initialization (Dominik Schmidt / #4597)
- @uppy/companion: allow dynamic S3 bucket (rmoura-92 / #4579)

## 4.7.0

Released: 2023-07-13
Included in: Uppy v3.12.0

- @uppy/companion: fix esm imports in production/transpiled builds (Dominik Schmidt / #4561)
- @uppy/box,@uppy/companion,@uppy/dropbox,@uppy/google-drive,@uppy/onedrive,@uppy/provider-views: Load Google Drive / OneDrive lists 5-10x faster & always load all files (Merlijn Vos / #4513)

## 4.6.0

Released: 2023-07-06
Included in: Uppy v3.11.0

- @uppy/companion: fix infinite recursion in uploader test (Mikael Finstad / #4536)
- @uppy/companion: bump semver from 7.3.7 to 7.5.3 (dependabot[bot] / #4529)
- @uppy/companion: fix part listing in s3 (Antoine du Hamel / #4524)
- @uppy/companion: implement refresh for authentication tokens (Mikael Finstad / #4448)

## 4.5.1

Released: 2023-06-19
Included in: Uppy v3.10.0

- @uppy/companion: switch from aws-sdk v2 to @aws-sdk/\* (v3) (Scott Bessler / #4285)
- @uppy/companion,@uppy/core,@uppy/dashboard,@uppy/golden-retriever,@uppy/status-bar,@uppy/utils: Migrate all lodash' per-method-packages usage to lodash. (LinusMain / #4274)
- @uppy/companion: revert randomness from file names (Mikael Finstad / #4509)
- @uppy/companion: Custom provider fixes (Mikael Finstad / #4498)
- @uppy/companion: fix 500 when file name contains non-ASCII chars (Antoine du Hamel / #4493)
- @uppy/companion: Use filename from content-disposition instead of relying on url, with fallback (Artur Paikin / #4489)
- @uppy/companion: fix companion implicitpath (Mikael Finstad / #4484)
- @uppy/companion: fix undefined protocol and example page (Mikael Finstad / #4483)

## 4.5.0

Released: 2023-04-18
Included in: Uppy v3.8.0

- @uppy/companion: increase max limits for remote file list operations (Mikael Finstad / #4417)

## 4.4.0

Released: 2023-04-04
Included in: Uppy v3.7.0

- @uppy/companion: add `service: 'companion'` to periodic ping (Mikael Finstad / #4383)
- @uppy/companion: add connection keep-alive to dropbox (Mikael Finstad / #4365)
- @uppy/companion: add missing env variable for standalone option (Mikael Finstad / #4382)
- @uppy/companion: add S3 prefix env variable (Mikael Finstad / #4320)
- @uppy/companion: allow local ips when testing (Mikael Finstad / #4328)
- @uppy/companion: fix typo in redis-emitter.js (Ikko Eltociear Ashimine / #4362)
- @uppy/companion: merge Provider/SearchProvider (Mikael Finstad / #4330)
- @uppy/companion: only body parse when needed & increased body size for s3 (Mikael Finstad / #4372)

## 4.3.0

Released: 2023-02-13
Included in: Uppy v3.5.0

- @uppy/companion: @uppy/companion upgrade grant dependency (Scott Bessler / #4286)

## 4.2.0

Released: 2023-01-26
Included in: Uppy v3.4.0

- @uppy/companion: allow customizing express session prefix (Mikael Finstad / #4249)
- @uppy/companion: Fix typo in KUBERNETES.md (Collin Allen / #4277)
- @uppy/companion: document how to run many instances (Mikael Finstad / #4227)

## 4.1.1

Released: 2022-11-16
Included in: Uppy v3.3.1

- @uppy/companion: send expire info for non-multipart uploads (Antoine du Hamel / #4214)

## 4.1.0

Released: 2022-11-10
Included in: Uppy v3.3.0

- @uppy/companion: change default S3 expiry from 300 to 800 seconds (Merlijn Vos / #4206)
- @uppy/companion: send expiry time along side S3 signed requests (Antoine du Hamel / #4202)

## 4.0.4

Released: 2022-10-19
Included in: Uppy v3.2.0

- @uppy/companion: add workaround for S3 accelerated endpoints (Mikael Finstad / #4140)
- @uppy/companion: fix error message (Mikael Finstad / #4125)

## 4.0.2

Released: 2022-09-25
Included in: Uppy v3.1.0

- @uppy/companion: Companion throttle progress by time (Mikael Finstad / #4101)
- @uppy/audio,@uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/companion,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/redux-dev-tools,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/store-redux,@uppy/svelte,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: add missing entries to changelog for individual packages (Antoine du Hamel / #4092)

## 4.0.1

Released: 2022-08-30
Included in: Uppy v3.0.1

- @uppy/companion: Fix Companion license (Merlijn Vos / #4044)

## 4.0.0

Released: 2022-08-22
Included in: Uppy v3.0.0

- Switch to ESM

## 4.0.0-beta.4

Released: 2022-08-16
Included in: Uppy v3.0.0-beta.5

- @uppy/companion: Companion: bring back default upload protocol (Mikael Finstad / #3967)
- @uppy/companion: enforce usage of uploadUrls (Mikael Finstad / #3965)
- @uppy/companion: fix crash if redis disconnects (Mikael Finstad / #3954)
- @uppy/companion: upgrade `ws` version (Antoine du Hamel / #3949)
- @uppy/companion: sort Dropbox response & refactor to async/await (Mikael Finstad / #3897)
- @uppy/companion: fix default getKey for non-standalone too (Mikael Finstad / #3945)
- @uppy/companion: remove `isobject` from dependencies (Antoine du Hamel / #3948)
- @uppy/companion: show deprecation message when using legacy s3 options (Antoine du Hamel / #3944)

## 4.0.0-beta.3

Released: 2022-08-03
Included in: Uppy v3.0.0-beta.4

- @uppy/companion,@uppy/tus: Upgrade tus-js-client to 3.0.0 (Merlijn Vos / #3942)

## 4.0.0-beta.2

Released: 2022-07-27
Included in: Uppy v3.0.0-beta.3

- @uppy/companion: update minimal supported Node.js version in the docs (Antoine du Hamel / #3902)
- @uppy/companion: upgrade `redis` to version 4.x (Antoine du Hamel / #3589)
- @uppy/companion: remove unnecessary ts-ignores (Mikael Finstad / #3900)
- @uppy/companion: remove `COMPANION_S3_GETKEY_SAFE_BEHAVIOR` env variable (Antoine du Hamel / #3869)

## 4.0.0-beta.1

Released: 2022-07-06
Included in: Uppy v3.0.0-beta.2

- @uppy/companion: remove deprecated duplicated metrics (Mikael Finstad / #3833)
- @uppy/companion: Companion 3 default to no s3 acl (Mikael Finstad / #3826)
- @uppy/companion: rewrite companion.app() to return an object (Mikael Finstad / #3827)
- @uppy/companion: remove companion provider compat api (Mikael Finstad / #3828)
- @uppy/companion: rewrite code for node >=14 (Mikael Finstad / #3829)
- @uppy/companion: remove chunkSize backwards compatibility (Mikael Finstad / #3830)
- @uppy/companion: Companion: make `emitSuccess` and `emitError` private (Mikael Finstad / #3832)
- @uppy/companion: do not use a default upload protocol (Mikael Finstad / #3834)

## 4.0.0-beta

Released: 2022-05-30
Included in: Uppy v3.0.0-beta

- @uppy/companion: remove `searchProviders` wrapper & move `s3` options (Merlijn Vos / #3781)
- @uppy/companion: remove support for EOL versions of Node.js (Antoine du Hamel / #3784)

## 3.7.1

Released: 2022-07-27
Included in: Uppy v2.13.1

- @uppy/companion: Companion app type (Mikael Finstad / #3899)

## 3.7.0

Released: 2022-07-06
Included in: Uppy v2.12.2

- @uppy/companion: Getkey safe behavior (Mikael Finstad / #3592)
- @uppy/companion: doc: fix Google Drive example (Antoine du Hamel / #3855)
- @uppy/companion: build an ARM64 container (Stuart Auld / #3841)

## 3.6.0

Released: 2022-05-30
Included in: Uppy v2.11.0

- @uppy/companion: expire redis keys after 1 day (Mikael Finstad / #3771)
- @uppy/companion: fix some linter warnings (Antoine du Hamel / #3752)

## 3.5.2

Released: 2022-04-27
Included in: Uppy v2.9.5

- @uppy/companion: Bump moment from 2.29.1 to 2.29.2 (dependabot[bot] / #3635)

## 3.5.0

Released: 2022-03-24
Included in: Uppy v2.9.0

- @uppy/companion: Companion server upload events (Mikael Finstad / #3544)
- @uppy/companion: fix `yarn test` command (Antoine du Hamel / #3590)
- @uppy/companion: Allow setting no ACL (Mikael Finstad / #3577)
- @uppy/companion: Small companion code and doc changes (Mikael Finstad / #3586)

## 3.4.0

Released: 2022-03-16
Included in: Uppy v2.8.0

- @uppy/companion: always log errors with stack trace (Mikael Finstad / #3573)
- @uppy/companion: Companion refactor (Mikael Finstad / #3542)
- @uppy/companion: Fetch all Google Drive shared drives (Robert DiMartino / #3553)
- @uppy/companion: Order Google Drive results by folder to show all folders first (Robert DiMartino / #3546)
- @uppy/companion: upgrade node-redis-pubsub (Mikael Finstad / #3541)
- @uppy/companion: reorder reqToOptions (Antoine du Hamel / #3530)

## 3.3.1

Released: 2022-03-02
Included in: Uppy v2.7.0

- @uppy/companion: fix unstable test (Mikael Finstad)
- @uppy/companion: replace debug (Mikael Finstad)
- @uppy/companion: Fix COMPANION_PATH (Mikael Finstad / #3515)
- @uppy/companion: Upload protocol "s3-multipart" does not use the chunkSize option (Gabi Ganam / #3511)

## 3.3.0

Released: 2022-02-17
Included in: Uppy v2.6.0

- @uppy/companion: fix unpslash author meta, sanitize metadata to strings and improve companion tests (Mikael Finstad / #3478)

## 3.2.1

Released: 2022-02-16
Included in: Uppy v2.5.1

- @uppy/companion: fix periodicPingUrls oops (Mikael Finstad / #3490)

## 3.2.0

Released: 2022-02-14
Included in: Uppy v2.5.0

- @uppy/companion: add support for COMPANION_UNSPLASH_SECRET (Mikael Finstad / #3463)
- @uppy/companion-client,@uppy/companion,@uppy/provider-views,@uppy/robodog: Finishing touches on Companion dynamic Oauth (Renée Kooi / #2802)
- @uppy/companion: fix broken thumbnails for box and dropbox (Mikael Finstad / #3460)
- @uppy/companion: Implement periodic ping functionality (Mikael Finstad / #3246)
- @uppy/companion: fix callback urls (Mikael Finstad / #3458)
- @uppy/companion: Fix TypeError when invalid initialization vector (Julian Gruber / #3416)
- @uppy/companion: Default to HEAD requests when the Companion looks to get meta information about a URL (Zack Bloom / #3417)

## 3.1.5

Released: 2022-01-04
Included in: Uppy v2.3.3

- @uppy/companion: improve private ip check (Mikael Finstad / #3403)

## 3.1.4

Released: 2021-12-21
Included in: Uppy v2.3.2

- @uppy/angular,@uppy/companion,@uppy/svelte,@uppy/vue: add `.npmignore` files to ignore `.gitignore` when packing (Antoine du Hamel / #3380)
- @uppy/companion: Upgrade ws in companion (Merlijn Vos / #3377)

## 3.1.3

Released: 2021-12-09
Included in: Uppy v2.3.1

- @uppy/companion: fix Dockerfile and deploy automation (Mikael Finstad / #3355)
- @uppy/companion: don't pin Yarn version in `package.json` (Antoine du Hamel / #3347)

## 3.1.2

Released: 2021-12-07
Included in: Uppy v2.3.0

- @uppy/companion: fix deploy Yarn version (Antoine du Hamel / #3327)
- @uppy/companion: upgrade aws-sdk (Mikael Finstad / #3334)
- @uppy/companion: Remove references of incorrect `options` argument for `companion.socket` (Mikael Finstad / #3307)
- @uppy/companion: Upgrade linting to 2.0.0-0 (Kevin van Zonneveld / #3280)
