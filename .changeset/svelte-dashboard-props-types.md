---
"@uppy/svelte": patch
---

Fix the `props` type of the `Dashboard` and `DashboardModal` components. Depending on the order packages were built in, the declarations could refer to undeclared type names, which left `props` unchecked. `@uppy/dashboard` is now always built first.
