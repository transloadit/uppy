# @uppy/status-bar

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/status-bar.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/status-bar)

The Status Bar plugin shows upload progress and speed, ETAs, pre- and
post-processing information, and lets users pause, resume, or cancel uploads.
Use it together with a minimal file source such as
[`@uppy/drag-drop`](https://uppy.io/docs/drag-drop/) or your own UI. It is also
built into [`@uppy/dashboard`](https://uppy.io/docs/dashboard/).

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import StatusBar from '@uppy/status-bar'

import '@uppy/core/css/style.min.css'
import '@uppy/status-bar/css/style.min.css'

const uppy = new Uppy().use(StatusBar, {
  target: '#status-bar',
  hideUploadButton: false,
  showProgressDetails: true,
  hideAfterFinish: true,
})
```

## Installation

```bash
npm install @uppy/core @uppy/status-bar
```

You can also import `StatusBar` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/status-bar/).

## License

[The MIT License](./LICENSE).
