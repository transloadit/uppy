---
"@uppy/angular": patch
---

The `uppy` input of `DashboardComponent`, `DashboardModalComponent` and `StatusBarComponent` now accepts `undefined` and `null`, so `[uppy]="uppy$ | async"` and bindings that are not set yet compile under `strictTemplates`. A component bound to an instance it cannot install its plugin on (for example because that instance already has a plugin with the same `id`) now picks up the next `uppy` it is given instead of ignoring every later change. Code that reads `component.uppy` (for example through `@ViewChild`) now sees `Uppy | undefined | null` in its types.
