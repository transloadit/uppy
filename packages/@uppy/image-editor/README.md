# @uppy/image-editor

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/image-editor.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/image-editor)

Image Editor is an image cropping, rotating, flipping, and resizing plugin for
Uppy, designed to be used with the Dashboard UI or with Uppy’s headless
`useImageEditor` hook.

**[Read the docs](https://uppy.io/docs/image-editor/)** |
**[Try it](https://uppy.io/examples/)**

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import ImageEditor from '@uppy/image-editor'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'
import '@uppy/image-editor/css/style.min.css'

const uppy = new Uppy()
  .use(Dashboard, { inline: true, target: '#uppy' })
  .use(ImageEditor, { quality: 0.8 })
```

## Installation

```bash
npm install @uppy/core @uppy/dashboard @uppy/image-editor
```

You can also import `ImageEditor` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/image-editor/).

## License

[The MIT License](./LICENSE).
