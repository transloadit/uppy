---
"@uppy/dashboard": patch
---

Show the "Add more" button based on `uppy.canAddFiles()`, so it stays available with `restrictions.whenFull: 'replace'`. Like the limit core enforces, it no longer counts ghost files that Golden Retriever is waiting to restore, so with `maxNumberOfFiles` reached only by ghost files the button is now shown. This needs the `@uppy/core` version that adds `canAddFiles()`. The large thumbnail of a single file is generated once when that file changes, also when it replaces another one. With `autoOpen`, a batch in which every file is refused no longer throws.
