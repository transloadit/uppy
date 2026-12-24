---
"@uppy/core": minor
---

Add `restrictions.whenFull: 'replace'`. When adding files would go over `maxNumberOfFiles`, the oldest files make room for the new ones instead of the new ones being refused. With `maxNumberOfFiles: 1` that is a single-file field, for an avatar, a logo or a cover image. The new files are validated first, so a file that fails a restriction never costs the user the files it would have replaced, and the swap is one state update. A file that failed to upload can be picked again to replace it. Ghost files that Golden Retriever is waiting to restore don't count towards the limit and are never replaced.

Add `uppy.canAddFiles()`, for UI that offers to add files.

Two changes for files that overwrite one with the same id, which is only possible when your `onBeforeFileAdded` allows duplicates: they no longer count twice towards `maxNumberOfFiles` and `maxTotalFileSize`, and a file can no longer be overwritten while it is uploading (it is refused as a duplicate), because the upload would carry on with the old data.
