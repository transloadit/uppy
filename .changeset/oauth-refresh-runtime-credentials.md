---
"@uppy/companion": patch
---

Refreshing an OAuth token now uses the same credentials and redirect URI as the login: the keys from the credentials endpoint (`credentialsURL` / `COMPANION_*_KEYS_ENDPOINT`) instead of the configured defaults, and the `transloadit_gateway` redirect URI when the credentials name one. Before, providers that check the redirect URI on refresh, such as OneDrive, could fail to refresh.
