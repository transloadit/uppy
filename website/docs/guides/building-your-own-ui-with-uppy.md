---
sidebar_position: 4
---

# Building your own UI with Uppy

Use [Uppy Core](/docs/uppy/) to manage files and upload state, then plug in an
uploader and render your own controls. This example uses a browser file input,
a submit button, and [XHR Upload](/docs/xhr-upload).

## Upload from a plain HTML form

In a project with a JavaScript bundler, install the two packages.

```shell
npm install @uppy/core @uppy/xhr-upload
```

Add the form and load your module. This example assumes a `POST /upload` route
on the same origin that accepts a multipart form with a `file` field and returns
a successful HTTP status after saving the file.

```html
<form id="upload-form">
  <label>
    File <input name="file" type="file" required />
  </label>
  <button type="submit">Upload</button>
  <p role="status"></p>
</form>
<script type="module" src="/src/upload.js"></script>
```

In `src/upload.js`, pass the selected `File` to Uppy. Use upload events to
show progress, and check `upload()`’s result to handle individual upload
failures.

```js
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'

const form = document.querySelector('#upload-form')
const button = form.querySelector('button')
const status = form.querySelector('[role="status"]')

const uppy = new Uppy().use(XHRUpload, {
  endpoint: '/upload',
  fieldName: 'file',
  allowedMetaFields: false,
})

uppy.on('upload-progress', (_file, { bytesUploaded, bytesTotal }) => {
  if (bytesTotal) {
    status.textContent = `Uploading ${Math.round((bytesUploaded / bytesTotal) * 100)}%`
  }
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const file = new FormData(form).get('file')
  if (!(file instanceof File) || button.disabled) return

  button.disabled = true
  status.textContent = 'Uploading…'

  try {
    uppy.clear()
    uppy.addFile({ name: file.name, type: file.type, data: file })
    const result = await uppy.upload()
    if (!result?.successful?.length) {
      throw new Error(String(result?.failed?.[0]?.error ?? 'Upload failed'))
    }
    status.textContent = `Uploaded ${file.name}`
    form.reset()
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Upload failed'
  } finally {
    button.disabled = false
  }
})
```

See the [Node XHR example](https://github.com/transloadit/uppy/tree/main/examples/xhr-node)
for a complete client and server. Call `uppy.destroy()` when unmounting an
uploader you create inside a component.

## Bundle size

A minimal **Core + XHR Upload** entry measures **18.1 kB gzipped**. It uses
`@uppy/core@6.3.2`, `@uppy/xhr-upload@6.0.1`, and esbuild `0.28.2`, with
minification, an ES2022 browser target, production mode, and gzip level 9.

```js
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'

window.uppy = new Uppy().use(XHRUpload, { endpoint: '/upload' })
```

This measures the uploader JavaScript. Add your app’s controls, dependencies,
and any styles when estimating the bundle your users will download.

## Use framework components and hooks

[React](/docs/react/), [Vue](/docs/vue/), and [Svelte](/docs/svelte/) provide
hooks and headless components for file selection, lists, and other upload
controls. Use these to wire Uppy into your framework’s lifecycle and keep
control over how the uploader looks. See the complete
[React](https://github.com/transloadit/uppy/tree/main/examples/react),
[Vue](https://github.com/transloadit/uppy/tree/main/examples/vue), and
[SvelteKit](https://github.com/transloadit/uppy/tree/main/examples/sveltekit)
example apps.
