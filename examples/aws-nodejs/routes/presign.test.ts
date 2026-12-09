import type { S3ClientConfig } from '@aws-sdk/client-s3'

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { S3Client } from '@aws-sdk/client-s3'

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

const checksumParams = ['x-amz-checksum-crc32', 'x-amz-sdk-checksum-algorithm']

function assertNoChecksumParams(url: string) {
  const { searchParams } = new URL(url)
  for (const param of checksumParams) {
    assert.equal(
      searchParams.has(param),
      false,
      `expected presigned URL not to contain ${param}: ${url}`,
    )
  }
}

describe('createS3Client', () => {
  // Control: proves the assertions below detect the bug. If this starts
  // failing, the AWS SDK default changed and the workaround may be obsolete.
  it('differs from a default S3Client, which adds checksum parameters', async () => {
    const result = await createPresignedUrl(
      new S3Client(config),
      { method: 'PUT', key: 'cat.jpg' },
      bucket,
    )

    assert.ok(result)
    const { searchParams } = new URL(result.url)
    for (const param of checksumParams) {
      assert.equal(searchParams.has(param), true, `expected ${param}`)
    }
  })

  it('presigns PutObject URLs without checksum parameters', async () => {
    const result = await createPresignedUrl(
      createS3Client(config),
      { method: 'PUT', key: 'cat.jpg', contentType: 'image/jpeg' },
      bucket,
    )

    assert.ok(result)
    assert.equal(result.key, 'uppy-nodejs-example/cat.jpg')
    assert.match(result.url, /uppy-nodejs-example\/cat\.jpg/)
    assert.match(result.url, /X-Amz-Signature=/)
    assertNoChecksumParams(result.url)
  })

  it('presigns UploadPart URLs without checksum parameters', async () => {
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
    assertNoChecksumParams(result.url)
  })

  it('cannot be overridden to add checksums back', async () => {
    const result = await createPresignedUrl(
      createS3Client({
        ...config,
        requestChecksumCalculation: 'WHEN_SUPPORTED',
      }),
      { method: 'PUT', key: 'cat.jpg' },
      bucket,
    )

    assert.ok(result)
    assertNoChecksumParams(result.url)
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
