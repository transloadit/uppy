---
"@uppy/dashboard": patch
---

Show the "Add more" button based on `uppy.canAddFiles()`, so it stays available with `restrictions.whenFull: 'replace'`. The large thumbnail of a single file is generated once when that file changes, also when it replaces another one.
