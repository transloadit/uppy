---
"@uppy/aws-s3": patch
---

Fix resuming multipart uploads with more than 1,000 uploaded parts. `listParts` now follows `NextPartNumberMarker` until `IsTruncated` is false and signs `part-number-marker` in SigV4 for later pages. Custom `signRequest` backends receive `partNumberMarker` on pages after the first and must forward it as the `part-number-marker` query parameter (for example, `PartNumberMarker: String(partNumberMarker)` in AWS SDK `ListPartsCommand`) for pagination beyond 1,000 parts to take effect.
