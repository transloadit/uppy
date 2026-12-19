---
"@uppy/core": minor
---

Add `restrictions.whenFull: 'replace'`. When adding files would go over `maxNumberOfFiles`, the oldest files make room for the new ones instead of the new ones being refused. With `maxNumberOfFiles: 1` that is a single-file field, for an avatar, a logo or a cover image. The new files are validated first, so a file that fails a restriction never costs the user the files it would have replaced, and the swap is one state update. Ghost files that Golden Retriever is waiting to restore don't count towards the limit and are never replaced.

The restrictions on all files together are now checked on the files as they would be after the change, so a file that overwrites one with the same id (when `onBeforeFileAdded` allows duplicates) no longer counts twice. Add `uppy.canAddFiles()`, for UI that offers to add files.

**Behaviour change:** `addFiles()` now updates the state before it emits `restriction-failed` for the files it refused, so `restriction-failed` now fires *after* `file-added` and `files-added` for the files that were accepted. (When new uploads aren't allowed, for example during an upload with `allowMultipleUploadBatches: false`, it is still also emitted before, as it was.) A `restriction-failed` listener that adds or removes files no longer has its change overwritten. If you relied on `restriction-failed` firing first, for example to reset UI before `files-added`, listen to both events instead.
