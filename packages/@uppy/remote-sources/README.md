# @uppy/remote-sources

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/remote-sources.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/remote-sources)

The Remote Sources plugin bundles Uppy’s remote provider plugins (such as Google
Drive, Dropbox, OneDrive, Box, Unsplash, Zoom, and URL) into a single plugin
configured with one [Companion](https://uppy.io/docs/companion/) URL.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import RemoteSources from '@uppy/remote-sources'

const uppy = new Uppy().use(RemoteSources, {
  companionUrl: 'https://companion.example.com',
})
```

## Installation

```bash
npm install @uppy/core @uppy/remote-sources
```

You can also import `RemoteSources` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/remote-sources/).

## License

[The MIT License](./LICENSE).
