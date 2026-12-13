---
'@uppy/core': patch
'@uppy/locales': patch
'@uppy/transloadit': patch
---

Show network errors with the new translatable `networkError` string instead of the fixed English message from `NetworkError`: in the "Failed to upload" notification, in the file's error, and after "Could not create Assembly" in `@uppy/transloadit`, where the plugin's own `locale` option applies. A message you changed yourself (for example in a Tus `onError` callback) is shown as it is. The original error is still logged.
