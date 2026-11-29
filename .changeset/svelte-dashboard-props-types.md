---
"@uppy/svelte": patch
---

Fix the `props` type of the `Dashboard` and `DashboardModal` components. Depending on the order Uppy's packages were built in for a release, the declarations could refer to undeclared type names (`DashboardOptions<M_1, B_1>` instead of `DashboardOptions<M, B>`), so `props` lost its `Meta` and `Body` types, and projects that type-check library declarations got `Cannot find name 'M_1'`. `@uppy/dashboard` is now always built first.
