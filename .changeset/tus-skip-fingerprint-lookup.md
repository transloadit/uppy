---
"@uppy/tus": patch
---

Skip `findPreviousUploads()` when `storeFingerprintForResuming` is `false` so pre-existing fingerprint entries are not resumed, and when `uploadUrl` is already set only adopt a matching storage entry instead of letting a different stored URL override it.
