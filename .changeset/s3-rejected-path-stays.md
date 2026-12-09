---
"@uppy/s3": patch
---

With `getGrant`, when `openFolderPath()` rejects a path (outside the grant, or with `.` or `..` segments), the browser now stays in the folder it was showing instead of jumping back to the root.
