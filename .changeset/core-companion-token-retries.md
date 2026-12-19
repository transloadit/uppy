---
'@uppy/core': patch
---

Report non-retryable 4xx responses to Companion upload token requests immediately, even when the response includes a `message` or `code`.
