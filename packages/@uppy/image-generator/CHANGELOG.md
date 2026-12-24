# @uppy/image-generator

## 2.0.2

### Patch Changes

- 43f9f26: Update README documentation and usage examples for Uppy v6.
- Updated dependencies [694389f]
- Updated dependencies [5e863dd]
  - @uppy/transloadit@6.2.0

## 2.0.1

### Patch Changes

- 715eb80: Move the source map of the minified CSS into a separate file. The `.min.css` files, and `image-editor.css` in `@uppy/components`, `@uppy/react`, `@uppy/vue` and `@uppy/svelte`, embedded it inline and were larger than the unminified CSS. They now link to an external `.css.map` instead, at about half the gzipped size.

## 2.0.0

### Minor Changes

- 84ad853: Import Preact from @uppy/core utilities to guarantee a single version across packages.

### Patch Changes

- c3c7cef: Bump shared runtime dependencies (preact, nanoid, lodash, classnames, shallow-equal, pretty-bytes, p-queue, tus-js-client, @transloadit/types @transloadit/prettier-bytes v1, is-mobile, exifr, compressorjs, rxjs, tslib). Also includes type-only fixes in `@uppy/companion`'s `jwt.ts` and `request.ts` to track `@types/jsonwebtoken` v9 and `@types/node`.
- Updated dependencies [675697d]
- Updated dependencies [7e8e04f]
- Updated dependencies [c3c7cef]
- Updated dependencies [ddffd2c]
- Updated dependencies [2608032]
- Updated dependencies [12de077]
- Updated dependencies [260804f]
- Updated dependencies [7ac2623]
- Updated dependencies [57f8daf]
- Updated dependencies [ad4050b]
- Updated dependencies [4a0e6c9]
- Updated dependencies [ca916f6]
- Updated dependencies [84ad853]
- Updated dependencies [1a1aef3]
  - @uppy/core@6.0.0
  - @uppy/transloadit@6.0.0

## 1.0.0

### Major Changes

- 5684efa: Introduce @uppy/image-generator to generate images based on a prompt using Transloadit

### Patch Changes

- Updated dependencies [5684efa]
- Updated dependencies [5684efa]
  - @uppy/provider-views@5.2.1
  - @uppy/transloadit@5.4.0
