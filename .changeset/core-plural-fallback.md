---
'@uppy/core': patch
---

Pick the plural form of a string by the rules of the locale it came from. A string that falls back to English (because the active locale doesn't translate it yet) now uses English plural rules, in Uppy and in its plugins, so a Chinese or Russian locale no longer shows "2 file". A custom string with fewer plural forms than its locale's rule asks for uses its last form instead of showing nothing.
