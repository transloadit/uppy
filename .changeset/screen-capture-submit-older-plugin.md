---
"@uppy/components": patch
---

`useScreenCapture`'s submit button stops the capture and calls `onSubmit` again when used with `@uppy/screen-capture` 6.0.2 or older, whose `submit()` returns nothing.
