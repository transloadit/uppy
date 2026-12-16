# @uppy/audio

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/audio.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/audio)

The Audio plugin for Uppy lets you record audio using a built-in or external
microphone, or any other audio device, on desktop and mobile.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Audio from '@uppy/audio'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'
import '@uppy/audio/css/style.min.css'

const uppy = new Uppy()
  .use(Dashboard, { inline: true, target: '#uppy' })
  .use(Audio)
```

## Installation

```bash
npm install @uppy/core @uppy/dashboard @uppy/audio
```

You can also import `Audio` from the pre-built ESM CDN bundle (`uppy.min.mjs`).
See the [quick start](https://uppy.io/docs/quick-start/) for instructions.

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/audio/).

## License

[The MIT License](./LICENSE).
