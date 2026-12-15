# @uppy/tus

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/tus.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/tus)

The Tus plugin brings [tus.io][] resumable file uploading to Uppy by wrapping
[tus-js-client][].

Tus is funded through [Open Collective](https://opencollective.com/tus). If your
product relies on resumable uploads, consider sponsoring it.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import Tus from '@uppy/tus'

const uppy = new Uppy().use(Tus, {
  endpoint: 'https://tusd.tusdemo.net/files/', // use your tus endpoint here
  retryDelays: [100, 1000, 3000, 5000],
})
```

## Installation

```bash
npm install @uppy/core @uppy/tus
```

You can also import `Tus` from the pre-built ESM CDN bundle (`uppy.min.mjs`).
See the [quick start](https://uppy.io/docs/quick-start/) for instructions.

## Documentation

- [Tus plugin docs](https://uppy.io/docs/tus/)
- [Supabase Storage resumable uploads guide](https://uppy.io/docs/guides/supabase-storage/)

## License

[The MIT License](./LICENSE).

[tus.io]: https://tus.io
[tus-js-client]: https://github.com/tus/tus-js-client
