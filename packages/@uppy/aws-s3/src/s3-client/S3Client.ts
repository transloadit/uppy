import type * as IT from './types.js'

import { fetcher } from '@uppy/core/utils'

import * as C from './consts.js'
import * as U from './utils.js'

/** Client errors won't go away by sending the same request again, except 429 (rate limit). */
const isRetryable = ({ status }: XMLHttpRequest): boolean =>
  status < 400 || status >= 500 || status === 429

abstract class S3Client {
  readonly requestAbortTimeout?: number

  constructor({
    requestAbortTimeout,
  }: { requestAbortTimeout?: number | undefined }) {
    this.requestAbortTimeout = requestAbortTimeout
  }

  /**
   * Helper to check if we're currently offline in a browser context.
   */
  protected isOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false
  }

  /**
   * Waits for the browser to come back online.
   * Returns a promise that resolves when the 'online' event fires,
   * or rejects if the abort signal is triggered.
   */
  protected waitForOnline(signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.isOffline()) {
        resolve()
        return
      }
      // Already online or not in browser
      if (
        typeof navigator === 'undefined' ||
        navigator.onLine === true ||
        navigator.onLine === undefined
      ) {
        resolve()
        return
      }

      // Already aborted
      if (signal?.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }

      const cleanup = () => {
        window.removeEventListener('online', onOnline)
        signal?.removeEventListener('abort', onAbort)
      }

      const onOnline = () => {
        cleanup()
        resolve()
      }

      const onAbort = () => {
        cleanup()
        reject(new DOMException('Upload aborted', 'AbortError'))
      }

      window.addEventListener('online', onOnline)
      signal?.addEventListener('abort', onAbort)
    })
  }

  /**
   * Runs `send` once the browser is online. When the browser goes offline
   * during it, waits for the connection and runs it again. Except for
   * single-request uploads, `send` includes the signing, since the URL may have
   * expired in the meantime.
   *
   * This covers every request, as `fetcher`'s own retries do, also when S3 may
   * have handled it and only the response was lost. A part is then overwritten
   * with the same bytes. So is an object, unless its signature expired and the
   * signer picks a new key: then the first copy stays behind, as after a manual
   * retry. A second create leaves an empty multipart upload behind. A second
   * complete never stores anything twice, but may fail with `NoSuchUpload` for a
   * file that is already stored; without it, that file would fail too.
   */
  protected async resendWhenCutOff<T>(
    send: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    for (let resends = 0; ; resends++) {
      await this.waitForOnline(signal)
      if (signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError')
      }
      try {
        return await send()
      } catch (err) {
        // Without a `request` it is an app's signer that failed, e.g. its fetch.
        const { name, request } = (err ?? {}) as Error & {
          request?: XMLHttpRequest | null
        }
        const cutOff =
          this.isOffline() &&
          name !== 'AbortError' &&
          (request == null || isRetryable(request))
        if (!cutOff || resends >= C.MAX_OFFLINE_RESENDS) throw err
      }
    }
  }

  /** Sends one request. Call it through `resendWhenCutOff`. */
  protected xhr({
    url,
    method,
    data,
    onProgress,
    signal,
    contentType,
    headers,
  }: {
    url: string
    method: IT.HttpMethod
    data?: XMLHttpRequestBodyInit
    onProgress?: IT.OnProgressFn
    signal?: AbortSignal
    contentType?: string
    headers?: Record<string, string>
  }) {
    return fetcher(url, {
      method,
      // XHR natively supports ArrayBuffer, Uint8Array, Blob, and string
      body: ['GET', 'HEAD'].includes(method) ? undefined : data,
      // The signer's headers come last so a `Content-Type` it signed wins over
      // the file's own type. `fetcher` folds names that differ only in case,
      // so this holds for a lowercase `content-type` too.
      headers: {
        ...(contentType ? { 'Content-Type': contentType } : {}),
        ...headers,
      },
      signal,
      timeout: this.requestAbortTimeout,
      retries: 3,
      // Offline, `resendWhenCutOff` takes over from fetcher's timed retries.
      shouldRetry: (xhr) => !this.isOffline() && isRetryable(xhr),
      onUploadProgress: (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(event.loaded, event.total)
        }
      },
    })
  }

  /** Uploads `data` with an S3 POST policy: a `multipart/form-data` POST of `fields` to the bucket `url`. */
  protected async postObject({
    url,
    fields,
    headers,
    data,
    onProgress,
    signal,
  }: {
    url: string
    fields: Record<string, string>
    headers?: Record<string, string>
    data: Blob
    onProgress?: IT.OnProgressFn
    signal?: AbortSignal
  }) {
    const xhr = await this.xhr({
      url,
      method: 'POST',
      data: U.buildPostPolicyForm(fields, data),
      // a Content-Type header would replace the form boundary the browser sets
      headers: U.omitContentType(headers),
      // the form envelope adds bytes, so scale progress to the file
      onProgress:
        onProgress &&
        ((loaded, total) =>
          onProgress(
            Math.min(data.size, Math.round((loaded / total) * data.size)),
            data.size,
          )),
      signal,
    })
    return {
      location: U.postObjectLocation(url, fields.key),
      etag: U.sanitizeETag(xhr.getResponseHeader('etag')),
      key: fields.key,
    }
  }

  public abstract putObject(params: IT.PutObjectParams): Promise<{
    location: string
    key: string
    etag: string | undefined
  }>

  public abstract createMultipartUpload(
    params: IT.CreateMultipartUploadParams,
  ): Promise<{
    uploadId: string
    key: string
  }>

  public abstract uploadPart(params: IT.UploadPartParams): Promise<{
    etag: string
  }>

  public abstract listParts(
    params: IT.ListPartsParams,
  ): Promise<IT.UploadPart[]>

  public abstract completeMultipartUpload(
    params: IT.CompleteMultipartUploadParams,
  ): Promise<{
    location: string
    bucket: string | undefined
    key: string
    etag?: string | undefined
  }>

  public abstract abortMultipartUpload(
    params: IT.AbortMultipartUploadParams,
  ): Promise<void>
}

export default S3Client
