---
"@uppy/transloadit": patch
---

Clear stale `file.tus.uploadUrl` when attaching a file to a newly created Assembly, so retrying a failed upload uploads to the new Assembly instead of resuming into the previous one. Also stop matching an Assembly upload without a `tus_upload_url` (for example a non-tus upload) to the first unfinished file.
