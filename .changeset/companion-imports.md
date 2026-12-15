---
'@uppy/companion': patch
---

Check the destination hostname on each tus request. Companion uses the same WHATWG URL for validation and connection settings, avoiding an extra `url.parse()` call and its Node.js deprecation warning `DEP0169`.

Keep WebDAV imports responsive when a server sends long XML declarations, fragmented responses or verbose error messages. Companion's protected HTTPS connections no longer support servers that offer only finite-field DHE cipher suites.
