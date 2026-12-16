---
"@uppy/companion": patch
---

Transloadit Storage: moves compare paths in Unicode NFC form, the form the catalog stores, so a name typed in another form (such as `e` followed by a combining accent) is no longer moved into itself or outside the session's folder, and moving it onto itself does nothing. Native moves are now marked as File Library moves, and Workspace keys from the static `workspaces` map are no longer sent with the `s3.sessionToken` of the upload settings.
