---
'@uppy/core': patch
'@uppy/remote-sources': patch
---

Changing or clearing the global locale with `uppy.setOptions()` now keeps plugin translation overrides, including those set on individual Remote Sources plugins. Use `plugin.setOptions({ locale })` to replace an override.
