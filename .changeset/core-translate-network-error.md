---
'@uppy/core': patch
'@uppy/locales': patch
---

Show network errors with the new translatable `networkError` string instead of the fixed English message from `NetworkError`, both in the "Failed to upload" notification and in the file's error. The original error message is still logged.
