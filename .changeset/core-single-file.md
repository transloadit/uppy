---
"@uppy/core": minor
---

Add the `singleFile` option. With `singleFile: true`, Uppy holds one file at a time and a newly added file takes the place of the current one, for an avatar, a logo or a cover image. The new file is validated first, so a file that fails a restriction never costs the user the file it would have replaced. It implies `restrictions.maxNumberOfFiles: 1` and throws when combined with another limit.
