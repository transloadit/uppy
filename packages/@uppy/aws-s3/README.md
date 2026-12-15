# @uppy/aws-s3

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/aws-s3.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/aws-s3)

The `@uppy/aws-s3` plugin uploads files directly from the browser to Amazon S3
and S3-compatible services (such as Cloudflare R2, DigitalOcean Spaces, and
MinIO), using single-part `PUT`/`POST` or multipart uploads (default for files
larger than 100 MiB).

Requests can be signed via `signRequest` (your backend returns presigned URLs),
`getCredentials` with `s3Endpoint` (client-side SigV4 with temporary
credentials), or `companionEndpoint` (Companion).

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```js
import Uppy from '@uppy/core'
import AwsS3 from '@uppy/aws-s3'

const uppy = new Uppy().use(AwsS3, {
  async signRequest({ method, key, uploadId, partNumber }) {
    const response = await fetch('/s3/presign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, key, uploadId, partNumber }),
    })
    if (!response.ok) throw new Error('Failed to sign S3 request')
    return response.json() // { url } (optionally with key, headers, or fields)
  },
})
```

## Installation

```bash
npm install @uppy/core @uppy/aws-s3
```

You can also import `AwsS3` from the pre-built ESM CDN bundle (`uppy.min.mjs`).
See the [quick start](https://uppy.io/docs/quick-start/) for instructions.

## Documentation

- [AWS S3 plugin docs](https://uppy.io/docs/aws-s3/)
- [Direct Cloudflare R2 & AWS S3 multipart upload guide](https://uppy.io/docs/guides/cloudflare-r2-s3-multipart/)

## License

[The MIT License](./LICENSE).
