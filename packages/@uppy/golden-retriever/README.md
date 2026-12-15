# @uppy/golden-retriever

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/golden-retriever.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/golden-retriever)

The GoldenRetriever plugin saves selected files in browser storage (IndexedDB
for metadata and small local blobs up to 10 MiB per file / 300 MiB total, plus
an optional Service Worker for larger local files), so that if the browser
refreshes or crashes, Uppy can restore everything and continue uploading.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import GoldenRetriever from '@uppy/golden-retriever'

const uppy = new Uppy().use(GoldenRetriever, {
  serviceWorker: false,
})
```

## Installation

```bash
npm install @uppy/core @uppy/golden-retriever
```

You can also import `GoldenRetriever` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/golden-retriever/).

## License

[The MIT License](./LICENSE).
