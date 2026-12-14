---
"@uppy/core": patch
---

Fix files coming back after `onBeforeFileAdded` removes them. Calling `uppy.removeFile()` (or changing a file with `setFileState()`) inside the hook was undone when the new file was added (with `addFiles()`, also when the hook then threw a `RestrictionError`), so replacing a file with `restrictions.maxNumberOfFiles: 1` left both files in state.
