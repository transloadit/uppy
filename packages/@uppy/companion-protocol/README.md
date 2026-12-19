# @uppy/companion-protocol

The types of the requests and responses between Uppy and
[Companion](https://uppy.io/docs/companion/), shared by both sides so they
can't drift apart.

Companion is a hosted service that serves every Uppy version ever released, so
this protocol only ever changes additively. `test/wire/` holds the recorded
requests and responses Companion's golden wire tests replay.

This package has no dependencies and no runtime code: it only exports types.
Client packages import its types only (`import type`).
