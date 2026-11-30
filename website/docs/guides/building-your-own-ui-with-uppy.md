---
sidebar_position: 4
---

# Building your own UI with Uppy

[Uppy Core](/docs/uppy/) keeps track of files and their upload state, so you can
build the controls yourself and leave the transfer to an uploader plugin. The
example on this page is a plain HTML form that sends one file with
[XHR Upload](/docs/xhr-upload).

## Upload from a plain HTML form

In a project with a JavaScript bundler, install the two packages.

```shell
npm install @uppy/core @uppy/xhr-upload
```

The example assumes a `POST /upload` route on the same origin. The route accepts
a multipart form with a `file` field and responds with a 2xx status and a JSON
body, such as `{"url": "https://example.com/files/photo.jpg"}`. Any JSON body
works, even `{}`. XHR Upload treats a response that isn’t JSON, such as an empty
`204`, as a failed upload. If your server responds that way, convert the
response with the [`getResponseData`](/docs/xhr-upload#getresponsedata) option.

To test against a ready-made server, use the one in the
[Node XHR example](https://github.com/transloadit/uppy/tree/main/examples/xhr-node).
It accepts the `file` field, responds with JSON, and allows cross-origin
requests. Start it as the example’s README describes, then set `endpoint` to
`http://localhost:3020/upload`. That example’s own client uses the Dashboard
instead of a custom form.

Add the form and a module script that loads `src/upload.js`, which you write
next.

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

In `src/upload.js`, pass the selected `File` to Uppy. The `upload-progress`
event drives the status line. `upload()` resolves even when the upload fails, so
check its result for errors.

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

Pick a file and submit the form. The status line counts up while the file
uploads, then shows `Uploaded <file name>`, and the form resets.

If your app removes the form without reloading the page, call `uppy.destroy()`
to cancel any upload in progress and uninstall the uploader.

## Bundle size

Core and XHR Upload together come to 18.1 kB gzipped. That figure is for the
entry below, built from `@uppy/core@6.3.2` and `@uppy/xhr-upload@6.0.1` with
esbuild `0.28.2` (minified, ES2022 browser target, production mode) and then
compressed with gzip level 9.

```js
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'

window.uppy = new Uppy().use(XHRUpload, { endpoint: '/upload' })
```

The figure counts only Uppy’s JavaScript. Your own controls, other dependencies,
and any CSS come on top of it.

## Use framework components and hooks

Uppy’s [React](/docs/react/), [Vue](/docs/vue/), and [Svelte](/docs/svelte/)
integrations have hooks and headless components for picking files, listing them,
and building other upload controls. They tie Uppy to your framework’s lifecycle
and leave the markup and styles to you. For complete apps, see the
[React](https://github.com/transloadit/uppy/tree/main/examples/react),
[Vue](https://github.com/transloadit/uppy/tree/main/examples/vue), and
[SvelteKit](https://github.com/transloadit/uppy/tree/main/examples/sveltekit)
examples.
