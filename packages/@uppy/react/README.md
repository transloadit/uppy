# @uppy/react

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/react.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/react)

React components and headless hooks for Uppy. Supports **React 18 and React 19**
(`react` and `react-dom` `^18.0.0 || ^19.0.0`).

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```tsx
import { useEffect, useState } from 'react'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/react/dashboard'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

export function Uploader() {
  const [uppy] = useState(() => new Uppy())

  useEffect(() => () => uppy.destroy(), [uppy])

  return <Dashboard uppy={uppy} />
}
```

For headless components (`<UppyContextProvider>`, `<Dropzone />`,
`<FilesList />`, `<UploadButton />`) and hooks (`useDropzone`, `useFileInput`,
`useWebcam`), import from `@uppy/react` and `@uppy/react/css/style.css`.

## Installation

```bash
npm install @uppy/core @uppy/react @uppy/dashboard
```

Install optional peer dependencies only for the plugins you use
(`@uppy/dashboard`, `@uppy/status-bar`, `@uppy/webcam`, `@uppy/screen-capture`,
or `@uppy/image-editor`).

## Documentation

- [React integration docs](https://uppy.io/docs/react/)
- [Headless Tailwind & shadcn/ui guide](https://uppy.io/docs/guides/headless-tailwind-shadcn/)
- [React + Uppy + Transloadit guide](https://uppy.io/docs/guides/uppy-transloadit/#react)

## License

[The MIT License](./LICENSE).
