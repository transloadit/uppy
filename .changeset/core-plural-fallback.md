---
'@uppy/core': patch
---

When a locale has more plural forms than the string it falls back to (for example a Czech, Russian or Ukrainian locale missing a key that only `en_US` has), use the string's last plural form instead of showing nothing.
