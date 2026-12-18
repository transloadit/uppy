---
"@uppy/transloadit": patch
---

Clear stale `file.tus.uploadUrl` when attaching a file to a newly created Assembly, so retrying a failed upload uploads to the new Assembly instead of resuming into the previous one.
