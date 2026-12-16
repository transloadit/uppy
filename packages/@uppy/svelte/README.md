# @uppy/svelte

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/svelte.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/svelte)

Svelte components and hooks (Svelte 5 for headless components and hooks) around
Uppy’s UI plugins.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```svelte
<script>
  import { onDestroy } from 'svelte'
  import Uppy from '@uppy/core'
  import Dashboard from '@uppy/svelte/dashboard'

  import '@uppy/core/css/style.min.css'
  import '@uppy/dashboard/css/style.min.css'

  const uppy = new Uppy()
  onDestroy(() => uppy.destroy())
</script>

<Dashboard {uppy} />
```

## Installation

```bash
npm install @uppy/core @uppy/svelte @uppy/dashboard
```

## Documentation

Documentation for this plugin can be found on the
[Uppy website](https://uppy.io/docs/svelte/).

## License

[The MIT License](./LICENSE).
