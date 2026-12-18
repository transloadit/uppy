---
"@uppy/core": minor
---

Add `restrictions.whenFull: 'replace'`. When adding files would go over `maxNumberOfFiles`, the oldest files make room for the new ones instead of the new ones being refused. With `maxNumberOfFiles: 1` that is a single-file field, for an avatar, a logo or a cover image. The new files are validated first, so a file that fails a restriction never costs the user the files it would have replaced, and the swap is one state update.

The restrictions on all files together are now checked on the files as they would be after the change, so a file that overwrites one with the same id (when `onBeforeFileAdded` allows duplicates) no longer counts twice. Add `uppy.canAddFiles()`, for UI that offers to add files.

`addFiles()` now updates the state before it emits `restriction-failed`, so a listener that adds or removes files no longer has its change overwritten. `restriction-failed` now fires after `files-added`.
