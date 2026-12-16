# @uppy/xhr-upload

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/xhr-upload.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/xhr-upload)

The XHRUpload plugin handles classic HTTP `POST`/`PUT` uploads with Uppy. If you
have an existing Apache, Nginx, Node.js, or other HTTP upload endpoint, this is
the Uppy uploader plugin you are looking for.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'

const uppy = new Uppy().use(XHRUpload, {
  endpoint: 'https://your-server.example.com/upload',
})
```

## Installation

```bash
npm install @uppy/core @uppy/xhr-upload
```

You can also import `XHRUpload` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/xhr-upload/).

## License

[The MIT License](./LICENSE).
