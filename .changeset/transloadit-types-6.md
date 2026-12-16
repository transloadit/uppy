---
'@uppy/transloadit': minor
---

Upgrade `@transloadit/types` from 4 to 6. The exported `AssemblyResponse`, `AssemblyFile`, `AssemblyResult` and `AssemblyInstructionsInput` types now follow the current API contract: Assembly URLs and `instance` can be `null`, `uploads` can contain reserved files that have no `id` yet, and some metadata fields accept more value types. TypeScript users may need to narrow these values. Restoring an Assembly now skips reserved files that have not been uploaded yet.
