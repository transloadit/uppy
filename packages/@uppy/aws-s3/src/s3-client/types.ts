import type { Promisable } from 'type-fest'

export interface PresignableRequestBase {
  key: string
  expiresIn?: number
}

export interface PutObjectRequest extends PresignableRequestBase {
  method: 'PUT'
  /**
   * MIME type of the object. Sent as a header on a presigned PUT. For a POST
   * policy, include it as the `Content-Type` field and policy condition.
   */
  contentType?: string
}
export interface DeleteObjectRequest extends PresignableRequestBase {
  method: 'DELETE'
}
export interface CreateMultipartUploadRequest extends PresignableRequestBase {
  method: 'POST'
}
export interface CompleteMultipartUploadRequest extends PresignableRequestBase {
  method: 'POST'
  uploadId: string
}
export interface DeleteMultipartUploadRequest extends PresignableRequestBase {
  method: 'DELETE'
  uploadId: string
}
export interface ListPartsRequest extends PresignableRequestBase {
  method: 'GET'
  uploadId: string
  /** Set on pages after the first when S3 truncates a ListParts response. */
  partNumberMarker?: number
}
export interface UploadPartRequest extends PresignableRequestBase {
  method: 'PUT'
  uploadId: string
  partNumber: number
}

/** Request data to be pre-signed */
export type PresignableRequest =
  | PutObjectRequest
  | DeleteObjectRequest
  | CreateMultipartUploadRequest
  | CompleteMultipartUploadRequest
  | DeleteMultipartUploadRequest
  | ListPartsRequest
  | UploadPartRequest

/** Response with the pre-signed URL */
export type PresignedResponse = {
  url: string
  /**
   * Overrides the requested key when the backend derives its own (e.g. adds a
   * prefix). Only honored on `putObject` and `createMultipartUpload`; later
   * requests already carry the right key. When `fields` is present,
   * `fields.key` is what S3 stores and wins over this.
   *
   * Without `fields`, return it whenever the server stores the object under a
   * different key, even if you don't read the key back. Without it the two
   * upload paths disagree about what `upload-success` reports: a single-part
   * `PUT` has no key to fall back on and reports the requested one, while a
   * multipart upload reports the key S3 echoes in
   * `CompleteMultipartUploadResult`. The same signer then yields a different
   * key depending on the file's size.
   */
  key?: string
  /**
   * Headers the URL was signed with (`X-Amz-SignedHeaders`), e.g.
   * `Content-Disposition`. Sent on the request; a `Content-Type` here
   * replaces the built-in one. Each must also be in the bucket's CORS
   * `AllowedHeaders`. Do not include browser-forbidden headers such as `Host`,
   * `Content-Length`, or `Date` in this object; JavaScript cannot set them.
   */
  headers?: Record<string, string>
  /**
   * Form fields of an S3 POST policy (`policy`, `x-amz-signature`, `key`, …).
   * When present the object is uploaded with a `multipart/form-data` POST to
   * `url` instead of a PUT. Only valid for the `{ method: 'PUT', key }`
   * (PutObject) request; multipart parts have no POST form. `fields.key` must
   * be the concrete object key (build it from `request.key`); the
   * `${filename}` placeholder is rejected. A `file` field and
   * `success_action_redirect` are rejected too. No `Content-Type` is sent
   * unless you add it as a field, so use `request.contentType`; a
   * `Content-Type` in `headers` is dropped on this path, other headers are
   * still sent.
   */
  fields?: Record<string, string>
}

/** Function that generates a pre-signed URL for a request */
export type SignRequestFn = (
  request: PresignableRequest,
) => Promisable<PresignedResponse>

/**
 * Temporary security credentials from STS or similar service.
 * These are used with getCredentials callback for client-side signing.
 */
export interface TemporaryCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
  /** ISO 8601 date string when credentials expire */
  expiration?: string
}

/**
 * Response from getCredentials callback.
 * Includes temporary credentials plus region info.
 */
export interface CredentialsResponse {
  credentials: TemporaryCredentials
  region: string
}

/** Function that retrieves temporary credentials */
export type GetCredentialsFn = (options?: {
  signal?: AbortSignal
}) => Promisable<CredentialsResponse>

/** Base configuration shared by both signing approaches */
type S3ConfigBase = {
  /** AWS region. Defaults to 'auto'. */
  region?: string | undefined
  /** Request size in bytes for multipart uploads. Defaults to 8MB. */
  requestSizeInBytes?: number | undefined
  /** Timeout in ms after which a request should be aborted. */
  requestAbortTimeout?: number | undefined
}

/** Config when using signRequest callback (region optional) */
type S3ConfigWithSignRequest = S3ConfigBase & {
  /** Function to sign requests. Called for each S3 API request. */
  signRequest: SignRequestFn
}

/** Config for the getCredentials callback (region optional). */
type S3ConfigWithGetCredentials = Omit<S3ConfigBase, 'region'> & {
  /** Function to retrieve temporary credentials for client-side signing. */
  getCredentials: GetCredentialsFn
  /** AWS region. Optional; falls back to the getCredentials response or 'auto'. */
  region?: string
  /** Endpoint URL of the S3-compatible service (e.g., 'https://s3.amazonaws.com/bucket-name') */
  endpoint: string
}

/** Configuration options for S3mini client */
export type S3Config = S3ConfigWithSignRequest | S3ConfigWithGetCredentials

export interface UploadPart {
  partNumber: number
  etag: string
}

/** Parameters for {@link S3Client.putObject}. */
export interface PutObjectParams {
  key: string
  data: Blob | File
  fileType?: string
  metadata?: Record<string, unknown>
  onProgress?: OnProgressFn
  signal?: AbortSignal
}

/** Parameters for {@link S3Client.createMultipartUpload}. */
export interface CreateMultipartUploadParams {
  key: string
  fileType?: string
  metadata?: Record<string, unknown>
  signal?: AbortSignal
}

/** Parameters for {@link S3Client.uploadPart}. */
export interface UploadPartParams {
  key: string
  uploadId: string
  data: XMLHttpRequestBodyInit
  partNumber: number
  onProgress?: OnProgressFn
  signal?: AbortSignal
}

/** Parameters for {@link S3Client.listParts}. */
export interface ListPartsParams {
  uploadId: string
  key: string
  signal?: AbortSignal
}

/** Parameters for {@link S3Client.completeMultipartUpload}. */
export interface CompleteMultipartUploadParams {
  key: string
  uploadId: string
  parts: UploadPart[]
  signal?: AbortSignal
}

/** Parameters for {@link S3Client.abortMultipartUpload}. */
export interface AbortMultipartUploadParams {
  key: string
  uploadId: string
  signal?: AbortSignal
}

/** Parameters for {@link S3mini.deleteObject}. */
export interface DeleteObjectParams {
  key: string
  signal?: AbortSignal
}

export type HttpMethod = 'POST' | 'GET' | 'HEAD' | 'PUT' | 'DELETE'

export type XmlValue = string | XmlMap | boolean | number | null
export interface XmlMap {
  [key: string]: XmlValue | XmlValue[] // one or many children
  [key: number]: XmlValue | XmlValue[] // allow numeric keys
}

/** Progress callback for upload operations */
export type OnProgressFn = (bytesUploaded: number, bytesTotal: number) => void
