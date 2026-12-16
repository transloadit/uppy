# @uppy/vue

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/vue.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/vue)

Vue 3 components and headless composables around Uppy’s UI plugins.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```vue
<script setup>
import { onBeforeUnmount } from 'vue'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/vue/dashboard'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

const uppy = new Uppy()
onBeforeUnmount(() => uppy.destroy())
</script>

<template>
  <Dashboard :uppy="uppy" />
</template>
```

## Installation

```bash
npm install @uppy/core @uppy/vue @uppy/dashboard
```

## Documentation

- [Vue integration docs](https://uppy.io/docs/vue/)
- [Vue + Uppy + Transloadit guide](https://uppy.io/docs/guides/uppy-transloadit/#vue)

## License

[The MIT License](./LICENSE).
