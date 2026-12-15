# @uppy/onedrive

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/onedrive.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/onedrive)

The OneDrive plugin for Uppy lets users import files from their Microsoft
OneDrive account.

A [Companion](https://uppy.io/docs/companion/) instance is required for the
OneDrive plugin to work. Companion handles authentication with Microsoft
OneDrive, downloads files from OneDrive, and uploads them to the destination.
This saves the user bandwidth, especially helpful on mobile connections.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import OneDrive from '@uppy/onedrive'

const uppy = new Uppy().use(OneDrive, {
  companionUrl: 'https://companion.example.com',
})
```

## Installation

```bash
npm install @uppy/core @uppy/onedrive
```

You can also import `OneDrive` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/onedrive/).

## License

[The MIT License](./LICENSE).
