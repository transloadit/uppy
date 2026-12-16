---
"@uppy/companion": minor
---

Standalone Companion can read its JSON configuration from the `COMPANION_CONFIG_JSON` environment variable or from a file named in `COMPANION_CONFIG_FILE`, besides `--config`/`-c`. An invalid configuration, both inline JSON and a file, or `--config` without a path is now an error.
