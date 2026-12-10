---
'@uppy/core': patch
---

Fix the status bar showing "Uploading" forever after `uppy.retryUpload()` retried one file while another file was still failed. Starting the retry cleared the global `error` state, and nothing set it again, so the status bar lost its error state and Retry button. When an upload ends and a file still has an error, core now sets the global `error` again.
