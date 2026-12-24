# @uppy/remote-sources

## 4.0.1

### Patch Changes

- ed79d9c: Changing the global locale with `uppy.setOptions()` now keeps plugin translation overrides, including those set on individual Remote Sources plugins. Use `plugin.setOptions({ locale })` to replace an override.
- 43f9f26: Update README documentation and usage examples for Uppy v6.
- Updated dependencies [08842b8]
- Updated dependencies [61900cc]
- Updated dependencies [b330c57]
  - @uppy/dashboard@6.0.5
  - @uppy/onedrive@6.0.2

## 4.0.0

### Patch Changes

- c3c7cef: Bump shared runtime dependencies (preact, nanoid, lodash, classnames, shallow-equal, pretty-bytes, p-queue, tus-js-client, @transloadit/types @transloadit/prettier-bytes v1, is-mobile, exifr, compressorjs, rxjs, tslib). Also includes type-only fixes in `@uppy/companion`'s `jwt.ts` and `request.ts` to track `@types/jsonwebtoken` v9 and `@types/node`.
- Updated dependencies [675697d]
- Updated dependencies [7e8e04f]
- Updated dependencies [c3c7cef]
- Updated dependencies [ddffd2c]
- Updated dependencies [2608032]
- Updated dependencies [b9253f7]
- Updated dependencies [260804f]
- Updated dependencies [7ac2623]
- Updated dependencies [ad4050b]
- Updated dependencies [4a0e6c9]
- Updated dependencies [84ad853]
- Updated dependencies [1a1aef3]
  - @uppy/url@6.0.0
  - @uppy/core@6.0.0
  - @uppy/google-drive@6.0.0
  - @uppy/dashboard@6.0.0
  - @uppy/facebook@6.0.0
  - @uppy/onedrive@6.0.0
  - @uppy/unsplash@6.0.0
  - @uppy/dropbox@6.0.0
  - @uppy/zoom@5.0.0
  - @uppy/box@5.0.0

## 3.1.0

### Minor Changes

- 79e6460: - Add PluginTypeRegistry and typed getPlugin overload in @uppy/core
  - Register plugin ids across packages so uppy.getPlugin('Dashboard' | 'Webcam') returns the concrete plugin type and removes the need to pass generics in getPlugin()

### Patch Changes

- Updated dependencies [cc3ff31]
- Updated dependencies [79e6460]
- Updated dependencies [ac12f35]
- Updated dependencies [4817585]
  - @uppy/dashboard@5.1.0
  - @uppy/google-drive@5.1.0
  - @uppy/instagram@5.1.0
  - @uppy/facebook@5.1.0
  - @uppy/onedrive@5.1.0
  - @uppy/unsplash@5.1.0
  - @uppy/dropbox@5.1.0
  - @uppy/core@5.2.0
  - @uppy/zoom@4.1.0
  - @uppy/box@4.1.0
  - @uppy/url@5.1.0

## 3.0.1

### Patch Changes

- 975317d: Removed "main" from package.json, since export maps serve as the contract for the public API.
- Updated dependencies [4b6a76c]
- Updated dependencies [975317d]
  - @uppy/core@5.0.2
  - @uppy/box@4.0.1
  - @uppy/dashboard@5.0.2
  - @uppy/dropbox@5.0.1
  - @uppy/facebook@5.0.1
  - @uppy/google-drive@5.0.1
  - @uppy/instagram@5.0.1
  - @uppy/onedrive@5.0.1
  - @uppy/unsplash@5.0.1
  - @uppy/url@5.0.1
  - @uppy/zoom@4.0.1

## 3.0.0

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

- Updated dependencies [e869243]
- Updated dependencies [c5b51f6]
  - @uppy/dashboard@5.0.0
  - @uppy/google-drive@5.0.0
  - @uppy/instagram@5.0.0
  - @uppy/facebook@5.0.0
  - @uppy/onedrive@5.0.0
  - @uppy/unsplash@5.0.0
  - @uppy/dropbox@5.0.0
  - @uppy/core@5.0.0
  - @uppy/zoom@4.0.0
  - @uppy/box@4.0.0
  - @uppy/url@5.0.0

## 2.4.2

### Patch Changes

- 1b1a9e3: Define "files" in package.json
- Updated dependencies [1b1a9e3]
  - @uppy/google-drive@4.4.2
  - @uppy/dashboard@4.4.2
  - @uppy/instagram@4.3.2
  - @uppy/facebook@4.3.2
  - @uppy/onedrive@4.3.2
  - @uppy/unsplash@4.4.2
  - @uppy/dropbox@4.3.2
  - @uppy/core@4.5.2
  - @uppy/zoom@3.3.2
  - @uppy/box@3.3.2
  - @uppy/url@4.3.2

## 2.4.0

### Minor Changes

- 0c24c5a: Use TypeScript compiler instead of Babel

### Patch Changes

- Updated dependencies [0c24c5a]
- Updated dependencies [0c24c5a]
  - @uppy/core@4.5.0
  - @uppy/box@3.3.0
  - @uppy/dashboard@4.4.0
  - @uppy/dropbox@4.3.0
  - @uppy/facebook@4.3.0
  - @uppy/google-drive@4.4.0
  - @uppy/instagram@4.3.0
  - @uppy/onedrive@4.3.0
  - @uppy/unsplash@4.4.0
  - @uppy/url@4.3.0
  - @uppy/zoom@3.3.0

## 2.3.3

Released: 2025-05-18
Included in: Uppy v4.16.0

- @uppy/audio,@uppy/box,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/google-drive-picker,@uppy/google-drive,@uppy/google-photos-picker,@uppy/image-editor,@uppy/instagram,@uppy/onedrive,@uppy/remote-sources,@uppy/screen-capture,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/webcam,@uppy/webdav,@uppy/zoom: ts: make locale strings optional (Merlijn Vos / #5728)

## 2.3.0

Released: 2025-01-06
Included in: Uppy v4.11.0

- @uppy/angular,@uppy/audio,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive-picker,@uppy/google-drive,@uppy/google-photos-picker,@uppy/google-photos,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/vue,@uppy/webcam,@uppy/webdav,@uppy/xhr-upload,@uppy/zoom: Remove "paths" from all tsconfig's (Merlijn Vos / #5572)

## 2.2.1

Released: 2024-12-05
Included in: Uppy v4.8.0

- @uppy/audio,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/google-photos,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: cleanup tsconfig (Mikael Finstad / #5520)

## 2.2.0

Released: 2024-08-29
Included in: Uppy v4.3.0

- @uppy/remote-sources: support companionKeysParams (Merlijn Vos / #5434)

## 2.1.0

Released: 2024-07-30
Included in: Uppy v4.1.0

- @uppy/remote-sources: fix options type (Merlijn Vos / #5364)

## 2.0.0-beta.4

Released: 2024-05-03
Included in: Uppy v4.0.0-beta.5

- @uppy/audio,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/remote-sources,@uppy/tus,@uppy/utils: Format (Murderlon)

## 2.0.0-beta.1

Released: 2024-03-28
Included in: Uppy v4.0.0-beta.1

- @uppy/remote-sources: migrate to TS (Merlijn Vos / #5020)

## 1.2.0

Released: 2024-03-27
Included in: Uppy v3.24.0

- @uppy/remote-sources: migrate to TS (Merlijn Vos / #5020)

## 1.0.2

Released: 2022-09-25
Included in: Uppy v3.1.0

- @uppy/audio,@uppy/aws-s3-multipart,@uppy/aws-s3,@uppy/box,@uppy/companion-client,@uppy/companion,@uppy/compressor,@uppy/core,@uppy/dashboard,@uppy/drag-drop,@uppy/drop-target,@uppy/dropbox,@uppy/facebook,@uppy/file-input,@uppy/form,@uppy/golden-retriever,@uppy/google-drive,@uppy/image-editor,@uppy/informer,@uppy/instagram,@uppy/locales,@uppy/onedrive,@uppy/progress-bar,@uppy/provider-views,@uppy/react,@uppy/redux-dev-tools,@uppy/remote-sources,@uppy/screen-capture,@uppy/status-bar,@uppy/store-default,@uppy/store-redux,@uppy/svelte,@uppy/thumbnail-generator,@uppy/transloadit,@uppy/tus,@uppy/unsplash,@uppy/url,@uppy/utils,@uppy/vue,@uppy/webcam,@uppy/xhr-upload,@uppy/zoom: add missing entries to changelog for individual packages (Antoine du Hamel / #4092)

## 1.0.0

Released: 2022-08-22
Included in: Uppy v3.0.0

- Switch to ESM

## 1.0.0-beta.3

Released: 2022-08-03
Included in: Uppy v3.0.0-beta.4

- @uppy/remote-sources: do not rely on `.name` property (Antoine du Hamel / #3941)

## 0.1.1

Released: 2022-07-27
Included in: Uppy v2.13.1

- @uppy/dashboard,@uppy/image-editor,@uppy/remote-sources: Fix `uppy.close()` crashes when remote-sources or image-editor is installed (Merlijn Vos / #3914)

## 0.1.0

Released: 2022-06-07
Included in: Uppy v2.12.0

- @uppy/remote-sources: Add @uppy/remote-sources preset/plugin (Artur Paikin / #3676)
