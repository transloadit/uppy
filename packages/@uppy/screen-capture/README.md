# @uppy/screen-capture

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/screen-capture.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/screen-capture)

The Screen Capture plugin for Uppy lets users record their screen, application
window, or browser tab and upload the recording directly.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import ScreenCapture from '@uppy/screen-capture'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'
import '@uppy/screen-capture/css/style.min.css'

const uppy = new Uppy()
  .use(Dashboard, { inline: true, target: '#uppy' })
  .use(ScreenCapture)
```

## Installation

```bash
npm install @uppy/core @uppy/dashboard @uppy/screen-capture
```

You can also import `ScreenCapture` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/screen-capture/).

## License

[The MIT License](./LICENSE).
