/**
 * The `/s3/multipart` endpoints, for S3 multipart uploads signed by Companion.
 * `test/wire/s3-multipart.json` has recorded examples of each.
 *
 * Companion answers a request that fails its own checks with a 4xx (or a 500
 * when it is misconfigured) and an `S3ErrorBody`. Errors from S3 itself, and
 * body parser errors, go to the host app's error handler; the standalone
 * server answers those with `{ message }`.
 */

/** The body of an error Companion's S3 endpoints report themselves. */
export interface S3ErrorBody {
  error: string
}

/** The query of every request on an existing upload, after its `:uploadId`. */
export interface MultipartUploadQuery {
  /** The object key, as `CreateMultipartUploadResponse` gave it. */
  key: string
}

/** `POST /s3/multipart`, as JSON. */
export interface CreateMultipartUploadRequest {
  /** Passed to Companion's `getKey` option, which decides the object key. */
  filename: string
  /** The Content-Type of the object. */
  type: string
  /**
   * The object's S3 metadata. Fields that aren't strings are sent to S3 as
   * their string form; anything other than an object counts as `{}`.
   */
  metadata?: Record<string, unknown>
}

/** The answer to `POST /s3/multipart`. Fields S3 leaves out are left out. */
export interface CreateMultipartUploadResponse {
  key?: string | undefined
  uploadId?: string | undefined
  bucket?: string | undefined
}

/**
 * A part as S3's ListParts returns it, passed on as it is: `ETag` keeps its
 * quotes, and other fields S3 adds come along.
 */
export interface ListedPart {
  PartNumber?: number | undefined
  ETag?: string | undefined
  Size?: number | undefined
  /** An ISO 8601 date. */
  LastModified?: string | undefined
}

/** The answer to `GET /s3/multipart/:uploadId`: every part uploaded so far. */
export type ListPartsResponse = ListedPart[]

/** The answer to `GET /s3/multipart/:uploadId/:partNumber` (1 to 10000). */
export interface SignPartResponse {
  /** A presigned URL to `PUT` the part to. */
  url: string
  /** Seconds until `url` expires. */
  expires: number
}

/**
 * The query of `GET /s3/multipart/:uploadId/batch`. Current Uppy versions
 * don't use this endpoint; older ones do.
 */
export interface BatchSignPartsQuery extends MultipartUploadQuery {
  /** Comma-separated part numbers, at most 100. */
  partNumbers: string
}

/** The answer to `GET /s3/multipart/:uploadId/batch`. */
export interface BatchSignPartsResponse {
  /** Presigned URLs to `PUT` the parts to, by part number. */
  presignedUrls: Record<string, string>
}

/** A part to combine. Other fields, such as checksums, are passed to S3. */
export interface CompletedPart {
  PartNumber: number
  /** With or without quotes. */
  ETag: string
}

/** `POST /s3/multipart/:uploadId/complete`, as JSON. */
export interface CompleteMultipartUploadRequest {
  parts: CompletedPart[]
}

/** The answer to `POST /s3/multipart/:uploadId/complete`. */
export interface CompleteMultipartUploadResponse {
  /** The URL of the object. */
  location?: string | undefined
  key?: string | undefined
  bucket?: string | undefined
}

/** The answer to `DELETE /s3/multipart/:uploadId`. */
export type AbortMultipartUploadResponse = Record<string, never>
