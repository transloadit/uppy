---
"@uppy/s3": patch
---

`openFolderPath()` keeps the panel busy until it reaches the folder, so toolbar actions and Done wait for it instead of using a folder on the way.
