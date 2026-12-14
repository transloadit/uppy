/**
 * POST /s3/presign — Presigned URLs for server-side signing (signRequest)
 *
 * The client sends the S3 operation details (method, key, uploadId, etc.)
 * and this endpoint returns a presigned URL. The browser then sends the
 * actual request directly to S3 using that URL.
 */

import type { $Command, S3ClientConfig } from '@aws-sdk/client-s3'

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { Router } from 'express'

const expiresIn = 900 // 15 minutes

// Objects are stored under this directory. Uppy proposes a key (the file
// name by default); the server decides where it actually goes.
const directory = 'uppy-nodejs-example'

/**
 * Create an S3 client suitable for presigning browser uploads.
 *
 * Defaults to the `COMPANION_AWS_*` environment variables; pass a config to
 * override them (for example in tests).
 */
export function createS3Client(
  config: S3ClientConfig = {
    region: process.env.COMPANION_AWS_REGION,
    credentials: {
      accessKeyId: process.env.COMPANION_AWS_KEY!,
      secretAccessKey: process.env.COMPANION_AWS_SECRET!,
    },
    forcePathStyle: process.env.COMPANION_AWS_FORCE_PATH_STYLE === 'true',
  },
): S3Client {
  return new S3Client({
    ...config,
    // Since AWS SDK v3 3.729.0, the client computes a CRC32 checksum by
    // default and `getSignedUrl` bakes it into the presigned URL
    // (`x-amz-checksum-crc32`). That checksum is computed over an empty body,
    // so it never matches the bytes the browser uploads and S3 (or R2)
    // rejects the PUT. Only add checksums when an operation requires them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
}

let s3Client: S3Client
function getS3Client() {
  s3Client ??= createS3Client()
  return s3Client
}

export interface PresignRequest {
  method?: string
  key?: string
  uploadId?: string
  partNumber?: string | number
  contentType?: string
}

export interface PresignCommand {
  command: $Command<any, any, any>
  /**
   * Set only when this request creates an object. Returned to Uppy, which
   * reuses it for every later request of the same upload.
   */
  objectKey?: string
}

/**
 * Map an Uppy `signRequest` payload to the S3 command to presign.
 *
 * Returns `undefined` for unsupported operations.
 */
export function buildPresignCommand(
  { method, key, uploadId, partNumber, contentType }: PresignRequest,
  bucket: string | undefined,
): PresignCommand | undefined {
  if (method === 'PUT' && uploadId && partNumber) {
    // UploadPart (multipart)
    return {
      command: new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: parseInt(String(partNumber), 10),
      }),
    }
  }
  if (method === 'PUT' && !uploadId && !partNumber) {
    // PutObject (simple upload)
    const objectKey = `${directory}/${key}`
    return {
      command: new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: contentType || 'application/octet-stream',
      }),
      objectKey,
    }
  }
  if (method === 'POST' && !uploadId) {
    // CreateMultipartUpload. This is the only multipart request where the
    // key may be changed. Parts, complete, abort and list arrive with the
    // key returned here and must be signed for it as-is.
    const objectKey = `${directory}/${key}`
    return {
      command: new CreateMultipartUploadCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: contentType || 'application/octet-stream',
      }),
      objectKey,
    }
  }
  if (method === 'POST' && uploadId) {
    // CompleteMultipartUpload
    return {
      command: new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
      }),
    }
  }
  if (method === 'DELETE' && uploadId) {
    // AbortMultipartUpload
    return {
      command: new AbortMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
      }),
    }
  }
  if (method === 'GET' && uploadId) {
    // ListParts
    return {
      command: new ListPartsCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
      }),
    }
  }
  return undefined
}

/**
 * Presign an Uppy `signRequest` payload with the given client.
 *
 * Returns `undefined` for unsupported operations.
 */
export async function createPresignedUrl(
  client: S3Client,
  request: PresignRequest,
  bucket: string | undefined,
): Promise<{ url: string; key?: string } | undefined> {
  const presignCommand = buildPresignCommand(request, bucket)
  if (!presignCommand) return undefined

  const { command, objectKey } = presignCommand
  const url = await getSignedUrl(client, command, { expiresIn })
  return objectKey ? { url, key: objectKey } : { url }
}

const router = Router()

export const presign = router.post('/s3/presign', async (req, res, next) => {
  // Before giving the presigned URL to the client, you should first check if
  // they are authorized to perform that operation, and if the request is legit.
  // For the sake of simplification, we skip that check in this example.

  try {
    const { method, key, uploadId, partNumber, contentType } = req.body

    if (!method || !key) {
      return res.status(400).json({ error: 'method and key are required' })
    }

    const result = await createPresignedUrl(
      getS3Client(),
      { method, key, uploadId, partNumber, contentType },
      process.env.COMPANION_AWS_BUCKET,
    )
    if (!result) {
      return res.status(400).json({ error: 'Unsupported operation' })
    }

    res.json(result)
  } catch (err) {
    next(err)
  }
})
