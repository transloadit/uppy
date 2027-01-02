# @uppy/core

## 6.5.1

### Patch Changes

- 04cd762: Fix a removed file coming back as a broken entry when a failing retry ends. This happened when a listener removed the file just before the retry started, or in a `state-update` as the retry left `currentUploads`.

## 6.5.0

### Minor Changes

- b330c57: `uppy.retryUpload()` now emits `complete` when the retried upload ends, like `upload()` and `retryAll()`. The result only contains the retried file. If a step of a retry fails (a pre- or postprocessor, or the uploader), the retry emits `error` and marks its files failed. This applies to `retryUpload()`, `retryAll()`, and `upload()` when it retries failed files; before, the last two only rejected, leaving the files looking like they still wait. Files that were removed or retried again meanwhile are not marked, and a retry left with no files (cancelled, or all of them retried again) reports nothing. `complete` now fires as soon as an upload finishes, so a listener sees whether other uploads are still running.
  
  New, experimental: `uppy.isUploadSessionComplete(result)` tells whether an upload result ends the session with every file uploaded: nothing failed, the upload was not cancelled, no other upload is running, and no file is still waiting, errored or postprocessing. `cancelAll()` now also ends uploads that were started with no files.
  
  So that retrying one of several files does not end the session early, Dashboard's `closeAfterFinish` and Form's `submitOnSuccess` now use it:
  
  - Dashboard closes the modal once the session is complete. It no longer closes after a cancelled upload, or while other files failed or still wait.
  - Form submits under the same condition, so it no longer submits after an upload with failed files or a cancelled one. A form with no files still submits.
  - The headless components' upload status waits for the last running upload, reports `ready` while an added file still waits to be uploaded, and `init` once the files are cleared.

### Patch Changes

- a3e83b6: Report non-retryable 4xx responses to Companion upload token requests immediately, even when the response includes a `message` or `code`.
- b433975: Fix Google Drive and Photos Picker sign-in when the user has already granted a YouTube scope in the same Google Cloud project.
- b1727e5: Fix a page freeze when an upload queue with no concurrency limit (`limit: 0`) resumes after a pause.
- ed79d9c: Changing the global locale with `uppy.setOptions()` now keeps plugin translation overrides, including those set on individual Remote Sources plugins. Use `plugin.setOptions({ locale })` to replace an override.

## 6.4.0

### Minor Changes

- 20d0e51: Expose the Preact automatic runtime.

### Patch Changes

- b2bb6f5: Ignore a Companion `i-am` header that isn't an absolute HTTP(S) URL without credentials, since it becomes the base URL of the OAuth popup.
- 4567a78: Return 400 instead of 500 when `/webdav/simple-auth` gets a body without a `form` object, or a WebDAV URL that is missing, blank, not an `http(s)` URL, or one Companion can't build a WebDAV client from (such as one with a bad percent escape), and don't log it as a provider failure. A bad URL is reported with the new `WEBDAV_INVALID_URL` code, which Uppy shows with the translatable `webdavInvalidUrl` string ("Enter a valid WebDAV URL") instead of a raw server message.
- 43f9fb2: When the WebDAV server rejects a login (401), for example a wrong share password, Companion now reports it with the new `WEBDAV_LOGIN_FAILED` code, which Uppy shows with the translatable `webdavLoginFailed` string ("The WebDAV server rejected the login. Check the URL and password"). Before, Companion answered 401, which Uppy treats as "not logged in" and handles by showing the login form again without any message.
- 449bf71: Fix `uppy.upload()` rejecting with `TypeError: Cannot read properties of undefined (reading 'error')` when `uppy.clear()` is called while an upload is running, including from a `postprocess-complete` listener. `clear()` now also drops the running uploads from state. It still doesn't emit `file-removed` or stop requests that are already running; call `uppy.cancelAll()` first for that.
- 13a9ad8: Fix the status bar showing "Uploading" forever after `uppy.retryUpload()` retried one file while another file was still failed. Starting the retry cleared the global `error` state, and nothing set it again, so the status bar lost its error state and Retry button. When the last running upload ends and a file still has a failed upload, core now sets the global `error` again. Files that are only missing required metadata don't count.
- 808cc50: Done no longer imports a file twice when a checked folder is listed again and its children were already loaded. Toolbar actions in a provider panel are disabled while a folder is loading.
- d8c883e: Fix files coming back after `onBeforeFileAdded` removes them. Calling `uppy.removeFile()` (or changing a file with `setFileState()`) inside the hook was undone when the new file was added (with `addFiles()`, also when the hook then threw a `RestrictionError`), so replacing a file with `restrictions.maxNumberOfFiles: 1` left both files in state.
- 84b74bc: Pick the plural form of a string by the rules of the locale it came from. A string that falls back to English (because the active locale doesn't translate it yet) now uses English plural rules, in Uppy and in its plugins, so a Chinese or Russian locale no longer shows "2 file". A custom string with fewer plural forms than its locale's rule asks for uses its last form instead of showing nothing.
- b2198a0: Fix a retried file being reported as successful by its original upload while the retry was still running. Retrying a file now moves it out of any upload that is still running, so only the retry reports it.
- 84b74bc: Make the "Not adding N files because they already exist" notification from provider views translatable, with the new pluralized `filesAlreadyExist` string.
- 84b74bc: Show network errors with the new translatable `networkError` string instead of the fixed English message from `NetworkError`: in the "Failed to upload" notification, in the file's error, and after "Could not create Assembly" in `@uppy/transloadit`, where the plugin's own `locale` option applies. A message you changed yourself (for example in a Tus `onError` callback) is shown as it is. The original error is still logged.
- 84b74bc: Show Google Drive's "Shared with me" folder with the new translatable `sharedWithMe` string instead of the English name Companion sends. Only the displayed name changes: upload paths (`relativePath`) still use Companion's name.
- 0ada2c6: Fix the Dashboard crashing with "Partial tree not complete" when a Dropbox search
  matched items that aren't mounted in the user's Dropbox (e.g. shared folders that
  weren't added), which have no path. Companion now leaves such items out, since they
  can't be browsed or addressed by path, instead of sending the request path
  `undefined`. The search view also now uses the ids it gave the results in its tree,
  so such a request path from an older Companion no longer breaks rendering.
- dba59ab: Aborting a request's signal after the request finished no longer resets its status to 0. With parallel S3 parts, a failed Companion request then reports its real status (e.g. 400) instead of 0, because the other parts' abort no longer reaches it.
- 7d7e72c: Google Picker: when the picked files can't be added, show "Failed to add files" instead of the raw `failedToAddFiles` key. The string only existed in @uppy/status-bar's locale, so it was missing unless the full `@uppy/locales` language pack was loaded. It is now part of @uppy/core's locale.
- 19b260b: Prevent concurrent Google Picker opening requests: overlapping `show()` calls now share one request. A request started before the controller is reset (for example on unmount, or React StrictMode's double mount) no longer opens a picker or an auth popup, saves a stale access token, or changes the loading state of the next request. If reading the stored access token fails, the next request reads it again instead of failing with the same error until the picker is remounted.
- 294fd47: Replace the `namespace-emitter` dependency with an equivalent event emitter inside `@uppy/core`. `on`, `once`, `off` and `emit` work as before, including `on('*')` and namespace listeners (a `dashboard` listener also receives `dashboard:modal-closed`), with four fixes: `off(event, fn)` now also removes a listener added with `once(event, fn)`; `*` listeners receive namespaced events regardless of the order in which listeners were added; `emit('*')` calls `*` listeners once instead of twice; and names such as `constructor` can be used as event names.
- 22fa75c: Make `addFiles()` linear instead of quadratic in the number of files. Adding 16k files took ~12s and now takes ~0.1s.
- c52f0c2: Say when connecting to a provider fails, and let it be retried.
  
  - A failed login now shows the connect screen again, so the user can retry. Before, when S3 auto-connected and Companion could not be reached, the plugin showed an empty folder with no way to connect.
  - S3 and Transloadit Storage: a `getGrant()` that rejects now shows "Connection with Companion failed", like a failed request, instead of only being logged. Its message is not shown; a `UserFacingApiError` it throws is still shown as is.
  - An OAuth login that cannot reach Companion for its pre-auth token (with `companionKeysParams`) now shows "Connection with Companion failed" instead of only being logged.
  - An OAuth login that fails for any reason other than the user closing the login window (the callback socket closes, Companion reports an error, no token comes back) now shows "Connection with Companion failed" instead of "Authentication aborted".
- 2a383b6: Fix two provider search bugs and an ordering bug in provider folders.
  
  - A search result whose path has no segments (such as `/`) no longer crashes the Dashboard with "Partial tree not complete".
  - Search results that share a path (older Companion versions sent `undefined` for some Dropbox items) are now listed as one entry instead of repeating the first one.
  - A file or folder that a search or an S3 deep link added to a folder before that folder listed it now stays below the loaded items while you scroll, until the page that contains it loads, instead of sitting between the first and second page.
- 3ca841b: `useRemoteSource` accepts an `onClose` option. `cancel` clears the selection and calls `onClose`. `done` calls `onClose` after it adds the files. When restrictions or `onBeforeFileAdded` reject every selected file, the picker stays open with the selection kept. A `done` that finishes after the consumer unmounted does not call `onClose`. The hook state also updates its `error` when files are added to or removed from Uppy, or when `uppy.setOptions()` changes restrictions or the locale, and upload progress no longer recomputes it. React no longer reopens the root folder when `onClose` is an inline function.
  
  `ProviderView#donePicking()` now resolves with whether the files were added, and `SearchProviderView#donePicking()` (Unsplash) returns it. When every selected file is rejected, the selection is kept instead of cleared, and the "Added N files" message only counts files that were added. Done no longer adds files when it is aborted while it still lists folders: by cancelling the selection, closing the Dashboard panel, or cancelling all uploads.
  
  `Thumbnail` no longer revokes the `preview` URL of remote files, which belongs to the caller.
- 4c7fed6: S3: opening a granted deep folder such as `tenant/photos/2026/` now lists only that folder instead of the root and every folder above it. Empty or missing folders are still checked against their parent's listing, so a stale link still stops at the nearest existing folder. A path outside the grant shows the root.
  
  Remote providers: a folder that was added to the tree before its parent was listed (for its breadcrumbs or as a search result) now appears in the parent's listing order once the parent is opened, and no longer appears twice when it is on a later page.
- 1f3e4c3: Fix a type error with `@uppy/transloadit`: its narrower `restored` event type conflicted with the one in `@uppy/core`. TypeScript 7 always reports it, and TypeScript 6 does when `skipLibCheck` is off.

## 6.3.2

### Patch Changes

- 5ed0aab: Remote providers:
  
  - If a selected folder fails to load after pressing "Done", no files are added and the picker stays open with the selection kept. Previously the files that did load were added and the selection was cleared, as if everything had succeeded. Cancelling while folders load (`uppy.cancelAll()`) also adds nothing; closing the panel adds nothing and clears the selection.
  - A failed Companion request now shows "Connection with Companion failed" through `uppy.info()`, which the Dashboard displays, when pressing "Done", opening a folder, loading more items, searching, logging out, or logging in with a username and password (WebDAV). A failed OAuth login is still only logged. Previously only Companion's user-facing errors were shown, and the rest were only logged. Errors that did not come from Companion are still only logged, and an expired login still shows the login screen.
- 7653846: Clear the initial online status check timeout in `destroy()`, so a destroyed `Uppy` instance no longer emits `is-online`/`is-offline` (or shows the offline informer) 3 seconds later and can be garbage collected right away.

## 6.3.1

### Patch Changes

- 628b3c0: Unmount UI plugins' Preact trees and remove the Dashboard modal's keyboard listener during uninstall. Removing an open DashboardModal now releases keyboard focus, restores focus to the element that had it before the modal opened (if that element is still on the page), and runs component cleanup, including pending panel transitions.
- f58058d: Deprecate the `tokenStorage` export. Use `defaultStorage` from `@uppy/core/companion-client` instead.
- f58058d: Allow various asynchronous interfaces and callbacks to be synchronous. Some methods that never awaited anything are no longer `async`; for example `Webcam#getVideo()` now returns its value directly.
- f58058d: Only access `localStorage` when a provider plugin's default token storage is used, so the plugins can be constructed during server-side rendering again.
- a16a4bf: Strip all trailing slashes from `companionUrl` (previously only one was stripped for HTTP requests, and none for websockets), so a `companionUrl` ending in `/` no longer produces `ws://host//api/...` and breaks remote uploads.

## 6.3.0

### Minor Changes

- b47ca2d: Implement `Symbol.dispose` in `Uppy`. This means instances now clean up themselves if the `using` keyword is used.
- 54d543c: **Experimental** manager mode is now headless: a file library renders it with `useS3Manager`. In manager mode the plugin no longer mounts into the Dashboard (no tab, no file drops, no `reopenAfterUpload` panel), and closing a Dashboard panel no longer resets its state or aborts its requests. `useS3Manager` warns when given a plugin in picker mode. Removed: the item detail dialog (opened by a click on a file) and S3's `getPreviewUrl`; the "Select multiple" toggle and the bulk-actions footer, with the `selectionActive` plugin state and `ProviderView.toggleSelectionMode()`; the core strings `openFileNamed`, `itemsSelected`, `selectMultiple`, `cancelSelection`, `close`, `detailSize`, `detailType` and `detailModified`; and the `--uppy-color-secondary` theming variable. `useS3Manager` and `createS3ManagerController` no longer have `state.selectionActive` or `toggleSelectionMode()`: a headless UI keeps its own selection mode and clears the selection with `cancelSelection()`.

  The `standalone` option is removed: the Dashboard shows its "Import from …" bar with Cancel, and the panel its Log out row, again. TransloaditStorage plugins that relied on `standalone` for manager mode now start in picker mode: pass `mode: 'manager'`.

  With the panel gone, so is what only it needed: the progress screen's Stop button (and the `stopOperation` string), and the busy state that disabled the header, filter and breadcrumbs during a long operation. Long operations, their progress text and `cancelLongOperation()` remain for `useS3Manager`. Picker mode is unchanged, including the item menu, toolbar actions and dialogs that Transloadit Storage's picker actions use.

  If an app runs manager mode inside a Dashboard with `@uppy/s3` 0.1.x or `@uppy/transloadit-storage` 0.1.x, the panel will be empty once its `^6.2.0` range picks up `@uppy/core` 6.3. Those plugins stay on 0.1.x, because a caret range on a 0.x version doesn't cross minors. Nothing throws. Render manager mode with `useS3Manager`, or keep `@uppy/core` on 6.2 until then. Picker mode is unaffected.

### Patch Changes

- 715eb80: Move the source map of the minified CSS into a separate file. The `.min.css` files, and `image-editor.css` in `@uppy/components`, `@uppy/react`, `@uppy/vue` and `@uppy/svelte`, embedded it inline and were larger than the unminified CSS. They now link to an external `.css.map` instead, at about half the gzipped size.
- 6088195: Google Drive Picker: close Google's picker dialog and show an error toast when it fails to load (e.g. because third-party cookies are blocked), instead of leaving an un-closable overlay over the page.
- a7a7997: Add an experimental `useS3Manager` hook and `createS3ManagerController` for `@uppy/s3` (and `@uppy/transloadit-storage`) in manager mode, so apps can render their own file manager instead of the ProviderView UI. ProviderView now exposes `submitDialog`, `cancelDialog`, `cancelLongOperation`, `canCancelOperation` and `getDetailItem` for headless UIs, and `toggleCheckbox` takes the rows in the order the UI shows them for shift-click ranges. A range can span folders: each folder's checked state is recomputed.

  The hook and the controller are experimental: they can change incompatibly in a minor release of `@uppy/react` or `@uppy/components`. Pin them with `~` if you depend on them.

  In manager mode, selecting every loaded item of a folder no longer marks the folder as fully selected while it has more pages, so the next page doesn't come in selected and a bulk action can't reach files nobody saw.

- a17c84d: Keep provider authentication state independent of preauthorization responses so the OAuth login button remains available with custom Companion credentials.

## 6.2.0

### Minor Changes

- 3f1aca3: Stricter TypeScript: caught errors are typed as `unknown`, and `noImplicitOverride` and `noImplicitReturns` are enabled for all packages.
  - `@uppy/core/utils`: add `toError`, `getErrorMessage`, `isAbortError` and `isRestrictionError` helpers. `@uppy/core/companion-client`: export `isAuthError`.
  - `@uppy/webcam`: `icon` is now public, like on other acquirer plugins. `start()` now returns a promise that settles once the camera is ready, instead of `undefined`.
  - `@uppy/url`: `handleRootDrop` and `handleRootPaste` are now public, as Dashboard and DropTarget call them. The failed-fetch notification's `details` is now the error message instead of the Error object.

### Patch Changes

- 4895bcc: Fix `target` option type to accept any plugin class (e.g. `target: Dashboard`).

## 6.1.0

### Minor Changes

- 480e44c: **Experimental** (marked `@experimental` in the types): the file-management additions below exist
  for `@uppy/s3` and will change incompatibly, also in minor releases.

  ProviderViews can now show per-item actions (`actions`, rendered as a "⋯" menu) and header `toolbarActions`, refresh the open folder with `refreshCurrentFolder()`, and ask the user for input with inline `prompt()` / `confirm()` dialogs. A new `mode: 'manager'` (a file library: clicking opens an item's details, multi-select behind a toggle, the selection feeds `bulkActions`) is a stopgap until a dedicated file manager plugin; `bulkActions` only exist there. The Companion client gained `deleteItem()`, `moveItem()` and `createFolder()` for providers that support mutations.

## 6.0.2

### Patch Changes

- c011da4: `fetcher` now folds header names that differ only in case into one entry (last
  one wins) instead of letting `XMLHttpRequest` combine their values.

## 6.0.1

### Patch Changes

- a4823a2: Deprecate `AbortController`, `AbortSignal`, and `createAbortError` exports. Users can use the builtin global equivalents instead.
- f31b3c5: Deprecate `hasProperty`. Use `Object.hasOwn` instead.

## 6.0.0

### Major Changes

- 7e8e04f: `@uppy/utils`, `@uppy/store-default`, `@uppy/companion-client` and `@uppy/provider-views`
  have been merged into `@uppy/core`
  ([#6370](https://github.com/transloadit/uppy/pull/6370)). No new versions of them will be
  published: their existing releases stay on npm but are deprecated in favour of the
  `@uppy/core` subpaths.

  | Removed package          | New import                    |
  | ------------------------ | ----------------------------- |
  | `@uppy/utils`            | `@uppy/core/utils`            |
  | `@uppy/store-default`    | `@uppy/core/store-default`    |
  | `@uppy/companion-client` | `@uppy/core/companion-client` |
  | `@uppy/provider-views`   | `@uppy/core/provider-views`   |

  Remove them from your `package.json` — every Uppy plugin already depends on `@uppy/core`, so
  there is now a single source of truth instead of a sub-dependency that could be pinned to
  an older copy in your lockfile.

  Also breaking:
  - Provider CSS moved: `@uppy/provider-views/css/style.min.css` →
    `@uppy/core/provider-views/css/style.min.css`. Most apps don't import this directly —
    it ships bundled in `@uppy/dashboard`'s CSS.
  - `RequestOptions` moved from `@uppy/utils` to `@uppy/core/companion-client`.
  - `CompanionClientProvider` and `CompanionClientSearchProvider` are removed. They were
    hand-maintained stand-ins that existed only because `@uppy/utils` could not see the
    real provider classes. Import `Provider` from `@uppy/core/companion-client` instead.

  Through the `uppy` meta-package or the CDN bundle, nothing changes: `server`
  (companion-client), `views.ProviderView` and `DefaultStore` keep their names and are
  repointed at the `@uppy/core` subpaths internally. Only direct imports of the four
  packages need the table above.

- ad4050b: Send token using websocket instead of window.opener.
  Breaking in `@uppy/core` because it needs newest version of Companion in order to work.
  Breaking in `@uppy/companion` because `companion.socket()` now requires `companionOptions` to be passed as the second argument.
- 4a0e6c9: Remove `isTouchDevice`

### Minor Changes

- ddffd2c: Narrow a number of `any` types to real types. Some affect the public interface.

  This also fixes some bugs the new types revealed:
  - The "copy link" helper now actually applies its styles to the temporary textarea it creates. Previously the style object was stringified to `"[object Object]"`, leaving the textarea unstyled and able to scroll the page when selected.
  - Cancelling the file card now emits `dashboard:file-edit-complete` with the file being edited, instead of `undefined`.
  - The "missing required meta fields" message now passes the file to a `metaFields` callback, which previously received `undefined`, and no longer throws when a field listed in the `requiredMetaFields` restriction has no matching entry in `metaFields`.

- 84ad853: Import Preact from @uppy/core utilities to guarantee a single version across packages.

### Patch Changes

- 675697d: Add `useGooglePicker` react hook and remove unused `RequestClient` options `name`, `pluginId` and `provider`.
- c3c7cef: Bump shared runtime dependencies (preact, nanoid, lodash, classnames, shallow-equal, pretty-bytes, p-queue, tus-js-client, @transloadit/types @transloadit/prettier-bytes v1, is-mobile, exifr, compressorjs, rxjs, tslib). Also includes type-only fixes in `@uppy/companion`'s `jwt.ts` and `request.ts` to track `@types/jsonwebtoken` v9 and `@types/node`.
- 2608032: Export the `Processor` type so consumers can type functions passed to `addPreProcessor`, `addPostProcessor`, and `addUploader`
- 260804f: Type `name` and `mimeType` on `PickedItemBase` as optional, matching what the
  Google Picker actually returns. `@types/google.picker` v0.0.52 corrected these
  to be optional because views other than Drive documents may omit them. Files
  picked without a name or mime type are passed through and resolved by Companion
  rather than failing the whole selection.

  `name` is now also optional on `MinimalRequiredUppyFile` (the type accepted by
  `uppy.addFile()`/`addFiles()`), which matches the existing runtime behaviour —
  `getFileName` already falls back to the mime type or `noname` when a file
  descriptor has no name.

- 7ac2623: uploadRemoteFile() now queues token request and websocket request as a single job in the request queue.
- 1a1aef3: Keep remote provider views within the Dashboard when breadcrumbs and filenames are long.

## 5.2.0

### Minor Changes

- 79e6460: - Add PluginTypeRegistry and typed getPlugin overload in @uppy/core
  - Register plugin ids across packages so uppy.getPlugin('Dashboard' | 'Webcam') returns the concrete plugin type and removes the need to pass generics in getPlugin()

### Patch Changes

- ac12f35: Fix: Move completed uploads exclusion logic into uploaders. This fixes the problem where postprocessors would not run for already uploaded files.
- 4817585: added icon to webdav provider, add css to truncate large file names
- Updated dependencies [ac12f35]
  - @uppy/utils@7.1.4

## 5.1.1

### Patch Changes

- 0c16fe4: - Make `file.data` nullable - Because for ghosts it will be `undefined` and we don't have any type to distinguish ghosts from other (local) files. This caused a crash, because we didn't check for `undefined` everywhere (when trying to store a blob that was `undefined`)
  - Introduce new field `progress`.`complete`: if there is a post-processing step, set it to `true` once post processing is complete. If not, set it to `true` once upload has finished.
  - Throw a proper `Nonexistent upload` error message if trying to upload a non-existent upload, instead of TypeError
  - Rewrite `Uppy.upload()` - this fixes two bugs:
    1. No more duplicate emit call when this.#restricter.validateMinNumberOfFiles throws (`#informAndEmit` and `this.emit('error')`)
    2. 'restriction-failed' now also gets correctly called when `checkRequiredMetaFields` check errors.
  - Don't re-upload completed files #5930
  - Split UppyFile into two intefaces distinguished by the `isRemote` boolean:
    - LocalUppyFile
    - RemoteUppyFile
  - Remove TagFile type - Use UppyFile instead.
  - Make `name` required on UppyFile (it is in reality always set)
  - Fix bug: `RestrictionError` sometimes thrown with a `file` property that was _not_ a `UppyFile`, but a `File`. This would happen if someone passed a `File` instead of a `MinimalRequiredUppyFile` into `core.addFile` (which is valid to do according to our API)
  - Improve some log messages
  - Simplify Uppy `postprocess-complete` handler
- Updated dependencies [0c16fe4]
  - @uppy/utils@7.1.1

## 5.1.0

### Minor Changes

- 5ba2c1c: Introduce the concept of server-side search and add support for it for the Dropbox provider. Previously, only client-side filtering in the currently viewed folder was possible, which was limiting. Now users using Companion with Dropbox can perform a search across their entire account.

### Patch Changes

- Updated dependencies [5ba2c1c]
  - @uppy/utils@7.1.0

## 5.0.2

### Patch Changes

- 4b6a76c: added missing exports.
- 975317d: Removed "main" from package.json, since export maps serve as the contract for the public API.
- Updated dependencies [975317d]
- Updated dependencies [9bac4c8]
  - @uppy/utils@7.0.2

## 5.0.1

### Patch Changes

- 49522ec: Remove preact/compat imports in favor of preact, preventing JSX type issues in certain setups.
- Updated dependencies [49522ec]
  - @uppy/utils@7.0.1

## 5.0.0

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

### Patch Changes

- Updated dependencies [d301c01]
- Updated dependencies [c5b51f6]
  - @uppy/utils@7.0.0
  - @uppy/store-default@5.0.0

## 4.5.3

### Patch Changes

- eee05db: Fix retry after setting missed metaFields requiring you to click "retry" and then "upload" again. Now "retry" immediately restarts the upload.

## 4.5.2

### Patch Changes

- 1b1a9e3: Define "files" in package.json
- Updated dependencies [1b1a9e3]
  - @uppy/store-default@4.3.2
  - @uppy/utils@6.2.2

## 4.5.0

### Minor Changes

- 0c24c5a: Use TypeScript compiler instead of Babel

### Patch Changes

- 0c24c5a: Resolve stale state in `checkAndUpdateFileState`
- Updated dependencies [0c24c5a]
  - @uppy/store-default@4.3.0
  - @uppy/utils@6.2.0

## 4.4.6

Released: 2025-06-02
Included in: Uppy v4.17.0

- @uppy/core: fix missing required meta field error not updating (Prakash / #5766)

## 4.4.5

Released: 2025-05-18
Included in: Uppy v4.16.0

- @uppy/core: fix undefined reference when cancelling an upload (Prakash / #5730)
- @uppy/audio,@uppy/box,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/google-drive-picker,@uppy/google-drive,@uppy/google-photos-picker,@uppy/image-editor,@uppy/instagram,@uppy/onedrive,@uppy/remote-sources,@uppy/screen-capture,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/webcam,@uppy/webdav,@uppy/zoom: ts: make locale strings optional (Merlijn Vos / #5728)

## 4.4.4

Released: 2025-04-08
Included in: Uppy v4.14.0

- @uppy/core: dry retryAll() and upload() (Mikael Finstad / #5691)
- @uppy/core: fix locale type for plugins (Merlijn Vos / #5700)
- @uppy/core: fix events when retrying with upload() (Prakash / #5696)

## 4.4.3

Released: 2025-03-13
Included in: Uppy v4.13.4

- @uppy/core: make upload() idempotent (Merlijn Vos / #5677)

## 4.4.2

Released: 2025-02-03
Included in: Uppy v4.13.2

- @uppy/core,@uppy/google-drive-picker,@uppy/google-photos-picker,@uppy/provider-views:

## 4.4.0

Released: 2025-01-06
Included in: Uppy v4.11.0

- @uppy/angular,@uppy/audio,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive-picker,@uppy/google-drive,@uppy/google-photos-picker,@uppy/google-photos,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/vue,@uppy/webcam,@uppy/webdav,@uppy/xhr-upload,@uppy/zoom: Remove "paths" from all tsconfig's (Merlijn Vos / #5572)

## 4.3.2

Released: 2025-01-06
Included in: Uppy v4.10.0

- @uppy/core,@uppy/dashboard,@uppy/provider-views,@uppy/store-redux,@uppy/url: build(deps): bump nanoid from 5.0.7 to 5.0.9 (dependabot[bot] / #5544)

## 4.3.1

Released: 2024-12-17
Included in: Uppy v4.9.0

- @uppy/core: bring back validateRestrictions (Merlijn Vos / #5538)

## 4.3.0

Released: 2024-12-05
Included in: Uppy v4.8.0

- @uppy/core,@uppy/provider-views: move useStore out of core (Mikael Finstad / #5533)
- @uppy/audio,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/google-photos,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: cleanup tsconfig (Mikael Finstad / #5520)

## 4.2.3

Released: 2024-10-31
Included in: Uppy v4.6.0

- @uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/google-photos,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react-native,@uppy/react,@uppy/redux-dev-tools,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/store-redux,@uppy/svelte,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: Fix links (Anthony Veaudry / #5492)

## 4.2.0

Released: 2024-08-29
Included in: Uppy v4.3.0

- @uppy/core,@uppy/dashboard: Pass container to `UIPlugin.render` for non-Preact integration (Merlijn Vos / #5437)

## 4.1.0

Released: 2024-07-30
Included in: Uppy v4.1.0

- @uppy/core,@uppy/store-default: export `Store` type (Merlijn Vos / #5373)

## 4.0.1

Released: 2024-07-15
Included in: Uppy v4.0.1

- @uppy/core: make `Meta` generic optional (Merlijn Vos / #5330)

## 4.0.0

Released: 2024-07-10
Included in: Uppy v4.0.0

- @uppy/core: bring back resetProgress (Merlijn Vos / #5320)
- @uppy/core: export UppyOptions, UppyFile, Meta, Body (Merlijn Vos / #5319)

## 4.0.0-beta.9

Released: 2024-06-04
Included in: Uppy v4.0.0-beta.10

- @uppy/core: remove unnecessary todo (Mikael Finstad / #5200)
- @uppy/core: remove `'upload-started'` event (Mikael Finstad / #5200)
- @uppy/core: add type tests (Merlijn Vos / #5153)
- @uppy/core: pass file to events consistently (Merlijn Vos / #5136)
- @uppy/core: remove `reason` (Antoine du Hamel / #5159)
- @uppy/core: remove `resetProgress` and `reset-progress` (Mikael Finstad / #5221)

## 4.0.0-beta.8

Released: 2024-05-22
Included in: Uppy v4.0.0-beta.8

- @uppy/core: resolve some (breaking) TODOs (Antoine du Hamel / #4824)

## 4.0.0-beta.7

Released: 2024-05-14
Included in: Uppy v4.0.0-beta.7

- @uppy/core: close->destroy, clearUploadedFiles->clear (Merlijn Vos / #5154)

## 4.0.0-beta.5

Released: 2024-05-03
Included in: Uppy v4.0.0-beta.5

- @uppy/core: make UppyEventMap more readable (Murderlon)
- @uppy/audio,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/remote-sources,@uppy/tus,@uppy/utils: Format (Murderlon)
- @uppy/core: add instance ID to generated IDs (Merlijn Vos / #5080)
- @uppy/core: reference updated i18n in Restricter (Merlijn Vos / #5118)

## 4.0.0-beta.4

Released: 2024-04-29
Included in: Uppy v4.0.0-beta.4

- @uppy/core: Release: uppy@3.24.2 (github-actions[bot] / #5084)
- @uppy/core: fix `setOptions` not re-rendereing plugin UI (Antoine du Hamel / #5082)

## 4.0.0-beta.3

Released: 2024-04-15
Included in: Uppy v4.0.0-beta.3

- @uppy/core: fix `setOptions` not re-rendereing plugin UI (Antoine du Hamel / #5082)

## 4.0.0-beta.2

Released: 2024-04-11
Included in: Uppy v4.0.0-beta.2

- @uppy/core: use variadic arguments for `uppy.use` (Antoine du Hamel / #4888)

## 4.0.0-beta.1

Released: 2024-03-28
Included in: Uppy v4.0.0-beta.1

- @uppy/core: refine type of private variables (Antoine du Hamel / #5028)
- @uppy/core: fix some type errors (Antoine du Hamel / #5015)
- @uppy/core: various type fixes (Antoine du Hamel / #4995)
- @uppy/core,@uppy/provider-views: Fix breadcrumbs (Evgenia Karunus / #4986)

## 3.13.1

Released: 2024-07-02
Included in: Uppy v3.27.2

- @uppy/core: add `clearUploadedFiles` to type definition (Augustine Smith / #5295)

## 3.12.0

Released: 2024-06-04
Included in: Uppy v3.26.0

- @uppy/core: check capabilities in clearUploadedFiles (Merlijn Vos / #5201)
- @uppy/core: PartialTree - change the `maxTotalFileSize` error (Evgenia Karunus / #5203)

## 3.11.3

Released: 2024-05-14
Included in: Uppy v3.25.3

- @uppy/core: make getObjectOfFilesPerState more efficient (Merlijn Vos / #5155)

## 3.11.2

Released: 2024-05-07
Included in: Uppy v3.25.2

- @uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/status-bar: Upgrade @transloadit/prettier-bytes (Merlijn Vos / #5150)

## 3.11.1

Released: 2024-05-03
Included in: Uppy v3.25.1

- @uppy/core: make UppyEventMap more readable (Murderlon)

## 3.11.0

Released: 2024-04-29
Included in: Uppy v3.25.0

- @uppy/core: add instance ID to generated IDs (Merlijn Vos / #5080)
- @uppy/core: reference updated i18n in Restricter (Merlijn Vos / #5118)

## 3.10.1

Released: 2024-04-15
Included in: Uppy v3.24.2

- @uppy/core: fix `setOptions` not re-rendereing plugin UI (Antoine du Hamel / #5082)

## 3.10.0

Released: 2024-03-27
Included in: Uppy v3.24.0

- @uppy/core: refine type of private variables (Antoine du Hamel / #5028)
- @uppy/core: fix some type errors (Antoine du Hamel / #5015)
- @uppy/core: various type fixes (Antoine du Hamel / #4995)
- @uppy/core,@uppy/provider-views: Fix breadcrumbs (Evgenia Karunus / #4986)

## 3.9.3

Released: 2024-02-28
Included in: Uppy v3.23.0

- @uppy/core: remove unused import (Antoine du Hamel / #4972)

## 3.9.2

Released: 2024-02-22
Included in: Uppy v3.22.2

- @uppy/core: fix plugin detection (Antoine du Hamel / #4951)
- @uppy/core,@uppy/utils: Introduce `ValidateableFile` & move `MinimalRequiredUppyFile` into utils (Antoine du Hamel / #4944)
- @uppy/core: improve `UIPluginOptions` types (Merlijn Vos / #4946)

## 3.9.1

Released: 2024-02-20
Included in: Uppy v3.22.1

- @uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/status-bar: bump `@transloadit/prettier-bytes` (Antoine du Hamel / #4933)

## 3.9.0

Released: 2024-02-19
Included in: Uppy v3.22.0

- @uppy/core: add utility type to help define plugin option types (antoine du hamel / #4885)
- @uppy/core: improve types of .use() (merlijn vos / #4882)
- @uppy/core: add `plugintarget` type and mark options as optional (antoine du hamel / #4874)
- @uppy/core: add `debuglogger` as export in manual types (antoine du hamel / #4831)
- @uppy/core: add missing requiredmetafields key in restrictions (darthf1 / #4819)
- @uppy/core: fix types (antoine du hamel / #4842)
- @uppy/core: refactor to ts (murderlon)

## 3.8.0

Released: 2023-12-12
Included in: Uppy v3.21.0

- @uppy/core: Fix onBeforeFileAdded with Golden Retriever (Merlijn Vos / #4799)

## 3.7.1

Released: 2023-11-12
Included in: Uppy v3.19.1

- @uppy/core,@uppy/dashboard,@uppy/react-native: Update Uppy's blue color to meet WCAG contrast requirements (Alexander Zaytsev / #4777)

## 3.7.0

Released: 2023-11-08
Included in: Uppy v3.19.0

- @uppy/core,@uppy/dashboard: don't cancel all files when clicking "done" (Mikael Finstad / #4771)
- @uppy/core: simplify types with class generic (JokcyLou / #4761)

## 3.6.1

Released: 2023-10-23
Included in: Uppy v3.18.1

- @uppy/core: fix `sideEffects` declaration (Antoine du Hamel / #4759)

## 3.6.0

Released: 2023-10-20
Included in: Uppy v3.18.0

- @uppy/core: mark the package as side-effect free (Antoine du Hamel / #4730)
- @uppy/core: type more events (Antoine du Hamel / #4719)

## 3.5.0

Released: 2023-09-05
Included in: Uppy v3.15.0

- @uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/companion-client,@uppy/core,@uppy/tus,@uppy/utils,@uppy/xhr-upload: Move remote file upload logic into companion-client (Merlijn Vos / #4573)

## 3.4.0

Released: 2023-08-15
Included in: Uppy v3.14.0

- @uppy/core: allow duplicate files with onBeforeFileAdded (Merlijn Vos / #4594)

## 3.2.1

Released: 2023-06-19
Included in: Uppy v3.10.0

- @uppy/companion,@uppy/core,@uppy/dashboard,@uppy/golden-retriever,@uppy/status-bar,@uppy/utils: Migrate all lodash' per-method-packages usage to lodash. (LinusMain / #4274)
- @uppy/core: Don't set late (throttled) progress event on a file that is 100% complete (Artur Paikin / #4507)
- @uppy/core: remove `state` getter from types (Antoine du Hamel / #4477)

## 3.2.0

Released: 2023-04-18
Included in: Uppy v3.8.0

- @uppy/core: improve performance of validating & uploading files (Mikael Finstad / #4402)
- @uppy/core,@uppy/locales,@uppy/provider-views: User feedback adding recursive folders take 2 (Mikael Finstad / #4399)

## 3.1.2

Released: 2023-04-04
Included in: Uppy v3.7.0

- @uppy/core: fix bug with `setOptions` (Nguyễn bảo Trung / #4350)

## 3.1.0

Released: 2023-03-07
Included in: Uppy v3.6.0

- @uppy/core: fix uppy.resetProgress() (Artur Paikin / #4337)
- @uppy/core: fix some types (Antoine du Hamel / #4332)
- @uppy/core: Fixed type of State.info to match reality being an array of info objects (Marc Bennewitz / #4321)

## 3.0.6

Released: 2023-02-13
Included in: Uppy v3.5.0

- @uppy/audio,@uppy/core,@uppy/dashboard,@uppy/screen-capture: Warn more instead of erroring (Artur Paikin / #4302)

## 3.0.5

Released: 2023-01-26
Included in: Uppy v3.4.0

- @uppy/core: fix metafields validation when used as function (Merlijn Vos / #4276)
- @uppy/core: fix typo in Uppy.test.js (Ikko Ashimine / #4235)

## 3.0.4

Released: 2022-10-24
Included in: Uppy v3.2.2

- @uppy/core: make cancel() and close() arguments optional in types (Merlijn Vos / #4161)

## 3.0.3

Released: 2022-10-19
Included in: Uppy v3.2.0

- @uppy/core: do not crash if a file is removed before the upload starts (Antoine du Hamel / #4148)
- @uppy/core: Fix Uppy.cancelAll and Uppy.close types (Sven Grunewaldt / #4128)

## 3.0.2

Released: 2022-09-25
Included in: Uppy v3.1.0

- @uppy/audio,@uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/companion,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/redux-dev-tools,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/store-redux,@uppy/svelte,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: add missing entries to changelog for individual packages (Antoine du Hamel / #4092)
- @uppy/core: Fix `Restrictor` counts ghost files against `maxNumberOfFiles` (Andrew McIntee / #4078)
- @uppy/core: fix types (Antoine du Hamel / #4072)

## 3.0.1

Released: 2022-08-30
Included in: Uppy v3.0.1

- @uppy/core,@uppy/dashboard,@uppy/thumbnail-generator: update definition type files for TS 4.8 compatibility (Antoine du Hamel / #4055)

## 3.0.0

Released: 2022-08-22
Included in: Uppy v3.0.0

- @uppy/core: core: uppy.addFile should accept browser File objects (Artur Paikin / #4020)
- @uppy/core,@uppy/dashboard,@uppy/status-bar: Style tweaks: use all: initial + other resets (Artur Paikin / #3983)
- Switch to ESM

## 3.0.0-beta.4

Released: 2022-08-16
Included in: Uppy v3.0.0-beta.5

- @uppy/core,@uppy/react: Fix all breaking todo comments for 3.0 (Merlijn Vos / #3907)

## 3.0.0-beta.2

Released: 2022-07-27
Included in: Uppy v3.0.0-beta.3

- @uppy/aws-s3,@uppy/core,@uppy/dashboard,@uppy/store-redux,@uppy/xhr-upload: upgrade `nanoid` to v4 (Antoine du Hamel / #3904)

## 3.0.0-beta.1

Released: 2022-06-09
Included in: Uppy v3.0.0-beta.1

- @uppy/core,@uppy/dashboard: fix types for some events (Antoine du Hamel / #3812)

## 2.3.2

Released: 2022-07-27
Included in: Uppy v2.13.1

- @uppy/core: Add missing type for retry-all event (Luc Boissaye / #3901)

## 2.3.1

Released: 2022-06-07
Included in: Uppy v2.12.0

- @uppy/core: fix `TypeError` when file was deleted (Antoine du Hamel / #3811)

## 2.3.0

Released: 2022-05-30
Included in: Uppy v2.11.0

- @uppy/angular,@uppy/audio,@uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/box,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/onedrive,@uppy/progress-bar,@uppy/react,@uppy/redux-dev-tools,@uppy/robodog,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/store-redux,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: doc: update bundler recommendation (Antoine du Hamel / #3763)
- @uppy/core: refactor to ESM (Antoine du Hamel / #3744)

## 2.2.0

Released: 2022-05-14
Included in: Uppy v2.10.0

- @uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/core,@uppy/react,@uppy/transloadit,@uppy/tus,@uppy/xhr-upload: proposal: Cancel assemblies optional (Mikael Finstad / #3575)
- @uppy/core: add definition for addFiles method (Matteo Padovano / #3556)
- @uppy/core: wrap plugins in div.uppy-Root and set dir attrubute in UIPlugin (Artur Paikin / #3692)

## 2.1.10

Released: 2022-04-27
Included in: Uppy v2.9.5

- @uppy/core: fix `TypeError` when file was removed (Antoine du Hamel / #3670)

## 2.1.9

Released: 2022-04-27
Included in: Uppy v2.9.4

- @uppy/core: fix `TypeError` when file was removed (Antoine du Hamel / #3650)

## 2.1.8

Released: 2022-04-07
Included in: Uppy v2.9.3

- @uppy/core: fix TypeError in event handler when file was removed (Antoine du Hamel / #3629)

## 2.1.7

Released: 2022-03-29
Included in: Uppy v2.9.1

- @uppy/core: refactor: replace deprecated String.prototype.substr() (CommanderRoot / #3600)

## 2.1.6

Released: 2022-03-16
Included in: Uppy v2.8.0

- @uppy/core: Abstract restriction logic in a new Restricter class (Merlijn Vos / #3532)

## 2.1.5

Released: 2022-02-14
Included in: Uppy v2.5.0

- @uppy/core,@uppy/dashboard,@uppy/thumbnail-generator: Add dashboard and UIPlugin types (Merlijn Vos / #3426)

## 2.1.4

Released: 2021-12-09
Included in: Uppy v2.3.1

- @uppy/aws-s3,@uppy/core,@uppy/dashboard,@uppy/store-redux,@uppy/xhr-upload: deps: use `nanoid/non-secure` to workaround react-native limitation (Antoine du Hamel / #3350)

## 2.1.3

Released: 2021-12-07
Included in: Uppy v2.3.0

- @uppy/core: disable loose transpilation for legacy bundle (Antoine du Hamel / #3329)
- @uppy/aws-s3,@uppy/box,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/google-drive,@uppy/image-editor,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/screen-capture,@uppy/status-bar,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/url,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: Refactor locale scripts & generate types and docs (Merlijn Vos / #3276)
