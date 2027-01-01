---
"@uppy/transloadit": patch
---

Fix a retry after a failed Assembly never ending. The new Assembly got no files, because files that had finished uploading to the failed one were skipped. They are now uploaded to the new Assembly. With `importFromUploadURLs`, they are imported from their existing upload URL instead of being uploaded again.
