# @uppy/dashboard

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/dashboard.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/dashboard)

Dashboard is a universal UI plugin for Uppy:

- Drag and drop, paste, select from local disk / my device
- UI for Webcam and remote sources: Google Drive, Dropbox (all optional, added
  via plugins)
- File previews and info
- Metadata editor
- Progress: total and for individual files
- Ability to pause/resume or cancel (depending on uploader plugin) individual or
  all files

**[Read the docs](https://uppy.io/docs/dashboard/)** |
**[Try it](https://uppy.io/examples/)**

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

const uppy = new Uppy().use(Dashboard, {
  target: 'body',
  inline: true,
})
```

## Installation

```bash
npm install @uppy/core @uppy/dashboard
```

You can also import `Dashboard` from the pre-built ESM CDN bundle
(`uppy.min.mjs`). See the [quick start](https://uppy.io/docs/quick-start/) for
instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/dashboard/).

## License

[The MIT License](./LICENSE).
