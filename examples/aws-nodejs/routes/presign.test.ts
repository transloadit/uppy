import type { S3ClientConfig } from '@aws-sdk/client-s3'

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPresignedUrl, createS3Client } from './presign.ts'

// Static, fake values: presigning happens locally and never contacts S3.
const config: S3ClientConfig = {
  region: 'us-east-1',
  credentials: {
    accessKeyId: 'TEST_ACCESS_KEY_ID',
    secretAccessKey: 'TEST_SECRET_ACCESS_KEY',
  },
}
const bucket = 'uppy-test-bucket'

describe('createS3Client', () => {
  it('presigns PutObject URLs under the server-chosen directory', async () => {
    const result = await createPresignedUrl(
      createS3Client(config),
      { method: 'PUT', key: 'cat.jpg', contentType: 'image/jpeg' },
      bucket,
    )

    assert.ok(result)
    assert.equal(result.key, 'uppy-nodejs-example/cat.jpg')
    assert.match(result.url, /uppy-nodejs-example\/cat\.jpg/)
    assert.match(result.url, /X-Amz-Signature=/)
  })

  it('presigns UploadPart URLs for the key as sent', async () => {
    const result = await createPresignedUrl(
      createS3Client(config),
      {
        method: 'PUT',
        key: 'uppy-nodejs-example/cat.jpg',
        uploadId: 'test-upload-id',
        partNumber: '3',
      },
      bucket,
    )

    assert.ok(result)
    assert.equal(result.key, undefined)
    const { searchParams } = new URL(result.url)
    assert.equal(searchParams.get('partNumber'), '3')
    assert.equal(searchParams.get('uploadId'), 'test-upload-id')
  })

  it('presigns ListParts URLs with part-number-marker when provided', async () => {
    const result = await createPresignedUrl(
      createS3Client(config),
      {
        method: 'GET',
        key: 'uppy-nodejs-example/big.bin',
        uploadId: 'test-upload-id',
        partNumberMarker: 1000,
      },
      bucket,
    )

    assert.ok(result)
    assert.equal(result.key, undefined)
    const { searchParams } = new URL(result.url)
    assert.equal(searchParams.get('uploadId'), 'test-upload-id')
    assert.equal(searchParams.get('part-number-marker'), '1000')
  })
})

describe('createPresignedUrl', () => {
  it('returns undefined for unsupported operations', async () => {
    const result = await createPresignedUrl(
      createS3Client(config),
      { method: 'PATCH', key: 'cat.jpg' },
      bucket,
    )

    assert.equal(result, undefined)
  })
})
