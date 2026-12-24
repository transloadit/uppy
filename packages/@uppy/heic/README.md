# @uppy/heic

Convert local HEIC and HEIF still photos to JPEG on selection so they can be
previewed in Dashboard, cropped with Image Editor, and uploaded with any Uppy
uploader plugin.

## Install

```bash
npm install @uppy/heic
```

`@uppy/heic` tries native browser image decoding first (for example Safari 17+).
For fallback decoding in browsers without native HEIC support (such as Chrome
and Firefox), either install the optional peer dependency
[`heic-to`](https://github.com/hoppergee/heic-to) (LGPL-3.0-or-later) and pass
`heicToDecoder` from `@uppy/heic/heic-to`, or provide your own `decoder`:

```bash
npm install @uppy/heic heic-to
```

```js
import Heic from '@uppy/heic'
import { heicToDecoder } from '@uppy/heic/heic-to'

uppy.use(Heic, { decoder: heicToDecoder })
```

See the [HEIC plugin documentation](https://uppy.io/docs/heic/) for options,
CSP requirements, and failure behavior.
