---
'@uppy/companion': patch
---

Check the destination hostname on each tus request. Companion compares the URL with the parser used by tus-js-client, which can trigger Node.js warning `DEP0169` for `url.parse()`.

Keep WebDAV imports responsive when a server sends long XML declarations, fragmented responses or verbose error messages. Companion's protected HTTPS connections no longer support servers that offer only finite-field DHE cipher suites.
