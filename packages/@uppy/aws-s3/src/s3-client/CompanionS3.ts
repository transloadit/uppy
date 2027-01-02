import type * as IT from './types.js'

import { NetworkError } from '@uppy/core/utils'

import * as C from './consts.js'
import S3Client from './S3Client.js'
import * as U from './utils.js'

type JsonOptions = {
  method?: IT.HttpMethod
  body?: unknown
  signal?: AbortSignal
}

/**
 * S3Companion is an S3Client that interacts with a Companion server to perform S3 operations.
 */
class S3Companion extends S3Client {
  readonly companionEndpoint: string

  constructor({
    companionEndpoint,
    requestAbortTimeout,
  }: { companionEndpoint: string; requestAbortTimeout?: number | undefined }) {
    super({ requestAbortTimeout })
    this.companionEndpoint = companionEndpoint
  }

  /**
   * Sends a JSON request to Companion, with the same retries, abort and offline
   * handling as the S3 requests themselves.
   */
  private _fetchJson<T>(path: string, options: JsonOptions = {}): Promise<T> {
    return this.resendWhenCutOff(
      () => this._fetchJsonOnce<T>(path, options),
      options.signal,
    )
  }

  /** `_fetchJson` for callers that are inside `resendWhenCutOff` already. */
  private async _fetchJsonOnce<T>(
    path: string,
    { method = 'GET', body, signal }: JsonOptions,
  ): Promise<T> {
    const data = body === undefined ? undefined : JSON.stringify(body)
    try {
      const xhr = await this.xhr({
        url: `${this.companionEndpoint}/s3${path}`,
        method,
        data,
        contentType: data ? 'application/json' : undefined,
        signal,
      })
      return xhr.responseText ? JSON.parse(xhr.responseText) : (null as T)
    } catch (err) {
      // Only status 0 is a real network error; anything else is an HTTP
      // error response from Companion and should not be reported as one.
      if (!(err instanceof NetworkError) || !err.request?.status) throw err
      const { request } = err
      let code: unknown
      try {
        code = JSON.parse(request.responseText).code
      } catch {
        // Non-JSON error body (e.g. proxy HTML error page)
      }
      throw Object.assign(
        new Error(`Companion request failed with status ${request.status}`),
        { request, status: request.status, code },
      )
    }
  }

  /**
   * Has Companion sign a request and hands the result to `send`. Signs once
   * more if S3 says the signature expired, e.g. while the device was asleep.
   * With `reuseSignature`, only that makes it sign again, not a dropped
   * connection.
   */
  private async _sendSigned<Signed, T>({
    sign,
    send,
    signal,
    reuseSignature = false,
    canSignAgain = true,
  }: {
    sign: () => Promise<Signed>
    send: (signed: Signed) => Promise<T>
    signal?: AbortSignal
    reuseSignature?: boolean
    canSignAgain?: boolean
  }): Promise<T> {
    let signed: Signed | undefined
    try {
      return await this.resendWhenCutOff(async () => {
        if (!reuseSignature || signed === undefined) signed = await sign()
        return send(signed)
      }, signal)
    } catch (err) {
      // Only HTTP error responses from S3: `_fetchJsonOnce` has turned
      // Companion's into plain errors, and status 0 is a real network error.
      if (!(err instanceof NetworkError) || !err.request?.status) throw err
      const { request } = err
      const s3Error = U.toServiceError(request)
      if (canSignAgain && U.isExpiredSignatureError(s3Error)) {
        return this._sendSigned({
          sign,
          send,
          signal,
          reuseSignature,
          canSignAgain: false,
        })
      }
      throw Object.assign(s3Error, { request })
    }
  }

  public override putObject({
    key: requestedKey,
    data,
    fileType = C.DEFAULT_STREAM_CONTENT_TYPE,
    metadata = {},
    onProgress,
    signal,
  }: IT.PutObjectParams) {
    const searchParams = new URLSearchParams({
      filename: requestedKey,
      type: fileType,
      ...Object.fromEntries(
        Object.entries(metadata).map(([k, v]) => [`metadata[${k}]`, String(v)]),
      ),
    })
    return this._sendSigned({
      sign: () =>
        this._fetchJsonOnce<{ url: string; fields: Record<string, string> }>(
          `/params?${searchParams}`,
          { signal },
        ),
      send: ({ url, fields }) =>
        this.postObject({ url, fields, data, onProgress, signal }),
      signal,
      // Companion picks a new key each time. If S3 stored the file and only the
      // response was lost, signing again would store a second copy.
      reuseSignature: true,
    })
  }

  public override async createMultipartUpload({
    key: requestedKey,
    fileType = C.DEFAULT_STREAM_CONTENT_TYPE,
    metadata,
    signal,
  }: IT.CreateMultipartUploadParams) {
    if (typeof fileType !== 'string') {
      throw new TypeError(`${C.ERROR_PREFIX}fileType must be a string`)
    }

    const { key, uploadId } = await this._fetchJson<{
      key?: string
      uploadId?: string
    }>('/multipart', {
      method: 'POST',
      body: { filename: requestedKey, metadata, type: fileType },
      signal,
    })

    if (uploadId == null) throw new Error('No uploadId returned')
    if (key == null) throw new Error('No key returned')

    return { uploadId, key }
  }

  public override async uploadPart({
    key,
    uploadId,
    data,
    partNumber,
    onProgress,
    signal,
  }: IT.UploadPartParams) {
    const xhr = await this._sendSigned({
      sign: () =>
        this._fetchJsonOnce<{ url: string }>(
          `/multipart/${encodeURIComponent(uploadId)}/${encodeURIComponent(partNumber)}?${new URLSearchParams({ key })}`,
          { signal },
        ),
      send: ({ url }) =>
        this.xhr({ url, method: 'PUT', data, onProgress, signal }),
      signal,
    })

    const etag = U.sanitizeETag(xhr.getResponseHeader('etag'))
    if (etag == null) {
      throw new Error(
        `${C.ERROR_PREFIX}Missing ETag in uploadPart response headers`,
      )
    }

    return { etag }
  }

  public override async listParts({
    uploadId,
    key,
    signal,
  }: IT.ListPartsParams): Promise<IT.UploadPart[]> {
    if (!uploadId) {
      throw new TypeError(C.ERROR_UPLOAD_ID_REQUIRED)
    }

    const parts = await this._fetchJson<{ PartNumber: string; ETag: string }[]>(
      `/multipart/${encodeURIComponent(uploadId)}?${new URLSearchParams({ key })}`,
      { signal },
    )

    return parts.map((p) => ({
      partNumber: parseInt(String(p.PartNumber), 10),
      etag: String(p.ETag),
    }))
  }

  public override async completeMultipartUpload({
    key,
    uploadId,
    parts,
    signal,
  }: IT.CompleteMultipartUploadParams) {
    const {
      location,
      bucket,
      key: resultKey,
    } = await this._fetchJson<{
      location: string
      bucket?: string
      key: string
    }>(
      `/multipart/${encodeURIComponent(uploadId)}/complete?${new URLSearchParams({ key })}`,
      {
        method: 'POST',
        body: {
          parts: parts.map((part) => ({
            PartNumber: part.partNumber,
            ETag: part.etag,
          })),
        },
        signal,
      },
    )

    return { location, bucket, key: resultKey }
  }

  public override async abortMultipartUpload({
    key,
    uploadId,
    signal,
  }: IT.AbortMultipartUploadParams) {
    await this._fetchJson(
      `/multipart/${encodeURIComponent(uploadId)}?${new URLSearchParams({ key })}`,
      { method: 'DELETE', signal },
    )
  }
}

export default S3Companion
