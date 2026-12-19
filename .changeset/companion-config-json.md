---
"@uppy/companion": minor
---

Standalone Companion can read its JSON configuration from the `COMPANION_CONFIG_JSON` environment variable or from a file named in `COMPANION_CONFIG_FILE`, besides `--config`/`-c`. An invalid configuration, both inline JSON and a file, or `--config` without a path is now an error, and `--config=path` is now read too. A list in the JSON configuration (such as `uploadUrls`, `corsOrigins` or `server.validHosts`) now replaces the one from the environment instead of being merged with it item by item, which could keep entries the configuration meant to remove.
