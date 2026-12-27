---
"@uppy/core": patch
---

Fix a removed file coming back as a broken entry when a failing retry ends. This happened when a listener removed the file just before the retry started, or in a `state-update` as the retry left `currentUploads`.
