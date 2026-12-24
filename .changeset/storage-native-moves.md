---
"@uppy/companion": patch
---

Transloadit Storage: moves compare paths in Unicode NFC form, the form the catalog stores. A rename typed in another form (such as `e` followed by a combining accent) no longer reports a failure after the move succeeded, Companion no longer refuses paths inside the session's folder because they, or the grant's `prefix`, are in that form, and moving a folder into itself or onto itself is caught for them too. Native moves are now marked as File Library moves, and Workspace keys from the static `workspaces` map are no longer sent with the `s3.sessionToken` of the upload settings. `TransloaditStorageProviderOptions` no longer has `sessionToken`: Workspace keys are never temporary credentials.
