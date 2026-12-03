---
"@uppy/transloadit": patch
---

When `assemblyOptions()` rejects or returns invalid params, each file is now marked as failed (`upload-error`), so it can be retried. Before, the files stayed queued without an error, and no new files could be added.
