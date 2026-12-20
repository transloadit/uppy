import type { Promisable } from 'type-fest'

import type Uppy from '../index.js'
import type { Body, Meta, RemoteUppyFile, UppyFile } from '../utils/index.js'

import pRetry, { AbortError } from 'p-retry'

import packageJson from '../../package.json' with { type: 'json' }
import {
  ErrorWithCause,
  fetchWithNetworkError,
  getSocketHost,
  isAbortError,
  toError,
  UserFacingApiError,
} from '../utils/index.js'
import stripTrailingSlash from '../utils/stripTrailingSlash.js'
import AuthError, { isAuthError } from './AuthError.js'
import { describeCompanionError } from './errorCodes.js'

export type RequestOptions = {
  method?: string
  data?: Record<string, unknown>
  skipPostResponse?: boolean
  signal?: AbortSignal
  authFormData?: unknown
  qs?: Record<string, string>
}

type CompanionHeaders = Record<string, string> | undefined

export type Opts = {
  companionUrl: string
  companionCookiesRule?: 'same-origin' | 'include' | 'omit'
  companionHeaders?: CompanionHeaders
  companionKeysParams?: Record<string, string>
}

const retryCount = 10 // set to a low number, like 2 to test manual user retries
const socketActivityTimeoutMs = 5 * 60 * 1000 // set to a low number like 10000 to test this

export const authErrorStatusCode = 401

class HttpError extends Error {
  statusCode: number

  constructor({
    statusCode,
    message,
  }: {
    statusCode: number
    message: string
  }) {
    super(message)
    this.name = 'HttpError'
    this.statusCode = statusCode
  }
}

/**
 * A `UserFacingApiError` that also keeps the HTTP status, so retries can tell
 * a 429 (retry) from a 413 (fail now). The status is not shown to the user.
 */
class UserFacingHttpError extends UserFacingApiError {
  statusCode: number

  constructor(statusCode: number, message: string, code?: string) {
    super(message, code)
    this.statusCode = statusCode
  }
}

async function handleJSONResponse<ResJson>(res: Response): Promise<ResJson> {
  if (res.status === authErrorStatusCode) {
    throw new AuthError()
  }

  if (res.ok) {
    // A mutation with nothing to report answers 204.
    return res.status === 204 ? (undefined as ResJson) : res.json()
  }

  let errMsg = `Failed request with status: ${res.status}. ${res.statusText}`
  let errData: { message?: unknown; code?: unknown; requestId?: unknown }
  try {
    errData = await res.json()

    const detail = errData.message ?? errData.code
    if (detail) errMsg = `${errMsg} message: ${detail}`
    if (errData.requestId) errMsg = `${errMsg} request-Id: ${errData.requestId}`
  } catch (cause) {
    // if the response contains invalid JSON, let's ignore the error data
    throw new Error(errMsg, { cause })
  }

  if (res.status >= 400 && res.status <= 499) {
    const { message, code } = errData
    if (typeof code === 'string') {
      throw new UserFacingHttpError(
        res.status,
        typeof message === 'string' ? message : code,
        code,
      )
    }
    if (typeof message === 'string' && message) {
      throw new UserFacingHttpError(res.status, message)
    }
  }

  throw new HttpError({ statusCode: res.status, message: errMsg })
}

function emitSocketProgress<M extends Meta, B extends Body>(
  uploader: { uppy: Uppy<M, B> },
  progressData: {
    progress: string // pre-formatted percentage number as a string
    bytesTotal: number
    bytesUploaded: number
  },
  file: UppyFile<M, B>,
): void {
  const { progress, bytesUploaded, bytesTotal } = progressData
  if (progress) {
    uploader.uppy.log(`Upload progress: ${progress}`)
    uploader.uppy.emit('upload-progress', file, {
      uploadStarted: file.progress.uploadStarted ?? 0,
      bytesUploaded,
      bytesTotal,
    })
  }
}

export default class RequestClient<M extends Meta, B extends Body> {
  static VERSION = packageJson.version

  #companionHeaders: CompanionHeaders

  uppy: Uppy<M, B>

  opts: Opts

  constructor(uppy: Uppy<M, B>, opts: Opts) {
    this.uppy = uppy
    this.opts = opts
    this.onReceiveResponse = this.onReceiveResponse.bind(this)
    this.#companionHeaders = opts.companionHeaders
  }

  setCompanionHeaders(headers: Record<string, string>): void {
    this.#companionHeaders = headers
  }

  [Symbol.for('uppy test: getCompanionHeaders')](): CompanionHeaders {
    return this.#companionHeaders
  }

  get hostname(): string {
    const { companion } = this.uppy.getState()
    const host = this.opts.companionUrl
    return stripTrailingSlash(companion?.[host] ? companion[host] : host)
  }

  headers(emptyBody = false): Promisable<Record<string, string>> {
    const defaultHeaders = {
      Accept: 'application/json',
      ...(emptyBody
        ? undefined
        : {
            // Passing those headers on requests with no data forces browsers to first make a preflight request.
            'Content-Type': 'application/json',
          }),
    }

    return {
      ...defaultHeaders,
      ...this.#companionHeaders,
    }
  }

  onReceiveResponse(res: Response): void {
    const { headers } = res
    const state = this.uppy.getState()
    const companion = state.companion || {}
    const host = this.opts.companionUrl

    const identifiedHost = headers.get('i-am')
    if (!identifiedHost) return
    let url: URL
    try {
      url = new URL(identifiedHost)
    } catch {
      return
    }
    // This value also becomes the OAuth popup URL, so active URL schemes
    // must never enter the cached Companion address.
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    if (url.username || url.password) return
    if (url.href !== companion[host]) {
      this.uppy.setState({
        companion: { ...companion, [host]: url.href },
      })
    }
  }

  #getUrl(url: string) {
    if (/^(https?:|)\/\//.test(url)) {
      return url
    }
    return `${this.hostname}/${url}`
  }

  protected async request<ResBody>({
    path,
    method = 'GET',
    data,
    skipPostResponse,
    skipSubclassHooks,
    signal,
  }: {
    path: string
    method?: string
    data?: Record<string, unknown>
    skipPostResponse?: boolean
    /** Use RequestClient's own `headers` and `onReceiveResponse`, ignoring subclass overrides. */
    skipSubclassHooks?: boolean
    signal?: AbortSignal
  }): Promise<ResBody> {
    const hooks = skipSubclassHooks ? RequestClient.prototype : this
    try {
      const headers = await hooks.headers.call(this, !data)
      const response = await fetchWithNetworkError(this.#getUrl(path), {
        method,
        signal,
        headers,
        credentials: this.opts.companionCookiesRule || 'same-origin',
        body: data ? JSON.stringify(data) : null,
      })
      if (!skipPostResponse) hooks.onReceiveResponse.call(this, response)

      return await handleJSONResponse<ResBody>(response)
    } catch (err) {
      // URL imports have no provider view. Both the Link plugin and upload
      // errors display the message directly.
      if (
        err instanceof UserFacingHttpError &&
        err.code === 'URL_CANNOT_CONNECT'
      ) {
        err.message = describeCompanionError(this.uppy.i18n, err)
      }

      // pass these through
      if (
        isAuthError(err) ||
        isAbortError(err) ||
        toError(err).name === 'UserFacingApiError'
      )
        throw err

      throw new ErrorWithCause(`Could not ${method} ${this.#getUrl(path)}`, {
        cause: err,
      })
    }
  }

  get<PostBody>(path: string, options?: RequestOptions): Promise<PostBody> {
    return this.request({ ...options, path })
  }

  post<PostBody>(
    path: string,
    data: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<PostBody> {
    return this.request<PostBody>({ ...options, path, method: 'POST', data })
  }

  delete<T>(
    path: string,
    data?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<T> {
    return this.request({ ...options, path, method: 'DELETE', data })
  }

  /**
   * Remote uploading uses a single queue admission per attempt:
   * 1. Acquire one queue slot.
   * 2. Reuse an existing serverToken or request a new one from Companion.
   * 3. Open/maintain the websocket and wait for Companion to finish.
   *
   * This prevents socket tokens from being created long before their websocket
   * session is admitted by the queue.
   */
  async uploadRemoteFile(
    file: RemoteUppyFile<M, B>,
    reqBody: Record<string, unknown>,
    options: { signal: AbortSignal; getQueue: () => any },
  ): Promise<void> {
    try {
      const { signal, getQueue } = options || {}
      const queue = getQueue()

      return await pRetry(
        () => {
          const queueRemoteUploadAttempt = queue.wrapPromiseFunction(
            async () => {
              const currentFile = this.uppy.getFile(file.id) as
                | RemoteUppyFile<M, B>
                | undefined
              if (currentFile == null) return undefined

              let serverToken = currentFile.serverToken

              if (serverToken != null) {
                this.uppy.log(`Connecting to exiting websocket ${serverToken}`)
              } else {
                serverToken = await this.#requestSocketTokenWithRetryStrategy({
                  file: currentFile,
                  postBody: reqBody,
                  signal,
                })

                if (!this.uppy.getFile(file.id)) return undefined

                this.uppy.setFileState(file.id, { serverToken })
              }

              const latestFile = this.uppy.getFile(file.id) as
                | RemoteUppyFile<M, B>
                | undefined
              if (latestFile == null) return undefined

              return this.#awaitRemoteFileUpload({
                file: latestFile,
                signal,
              })
            },
          )

          return queueRemoteUploadAttempt().abortOn(signal)
        },
        {
          retries: retryCount,
          signal,
          onFailedAttempt: ({ error }) =>
            this.uppy.log(
              `Retrying upload due to: ${error.message}`,
              'warning',
            ),
        },
      )
    } catch (err) {
      // this is a bit confusing, but note that an error with the `name` prop set to 'AbortError' (from AbortController)
      // is not the same as `p-retry` `AbortError`
      if (isAbortError(err)) {
        // The file upload was aborted, it’s not an error
        return undefined
      }

      this.uppy.emit('upload-error', file, toError(err))
      throw err
    }
  }

  #requestSocketToken = async ({
    file,
    postBody,
    signal,
  }: {
    file: RemoteUppyFile<M, B>
    postBody: Record<string, unknown>
    signal: AbortSignal
  }): Promise<string> => {
    if (file.remote?.url == null) {
      throw new Error('Cannot connect to an undefined URL')
    }

    const res = await this.post<{ token: string }>(
      file.remote.url,
      {
        ...file.remote.body,
        ...postBody,
      },
      { signal },
    )

    return res.token
  }

  #requestSocketTokenWithRetryStrategy = async ({
    file,
    postBody,
    signal,
  }: {
    file: RemoteUppyFile<M, B>
    postBody: Record<string, unknown>
    signal: AbortSignal
  }): Promise<string> => {
    try {
      return await this.#requestSocketToken({ file, postBody, signal })
    } catch (outerErr) {
      // throwing AbortError will cause p-retry to stop retrying
      if (isAuthError(outerErr)) throw new AbortError(outerErr)

      if (!(outerErr instanceof Error)) throw outerErr
      // request() passes user-facing errors through and wraps other HTTP errors.
      const err = outerErr.cause ?? outerErr

      const isRetryableHttpStatus = (statusCode: number) =>
        [408, 409, 429, 418, 423].includes(statusCode) ||
        (statusCode >= 500 &&
          statusCode <= 599 &&
          ![501, 505].includes(statusCode))
      if (
        (err instanceof HttpError || err instanceof UserFacingHttpError) &&
        !isRetryableHttpStatus(err.statusCode)
      ) {
        throw new AbortError(err)
      }

      // p-retry will retry most other errors,
      // but it will not retry TypeError (except network error TypeErrors)
      throw err
    }
  }

  /**
   * This method will ensure a websocket for the specified file and returns a promise that resolves
   * when the file has finished downloading, or rejects if it fails.
   * It will retry if the websocket gets disconnected
   */
  async #awaitRemoteFileUpload({
    file,
    signal,
  }: {
    file: RemoteUppyFile<M, B>
    signal: AbortSignal
  }): Promise<void> {
    let removeEventHandlers: () => void

    const { capabilities } = this.uppy.getState()

    try {
      return await new Promise((resolve, reject) => {
        const token = file.serverToken
        const host = getSocketHost(file.remote!.companionUrl)

        let socket: WebSocket | undefined
        let socketAbortController: AbortController
        let activityTimeout: ReturnType<typeof setTimeout>

        let { isPaused } = file

        const socketSend = (action: string, payload?: unknown) => {
          if (socket == null || socket.readyState !== socket.OPEN) {
            this.uppy.log(
              `Cannot send "${action}" to socket ${
                file.id
              } because the socket state was ${String(socket?.readyState)}`,
              'warning',
            )
            return
          }

          socket.send(
            JSON.stringify({
              action,
              payload: payload ?? {},
            }),
          )
        }

        function sendState() {
          if (!capabilities.resumableUploads) return

          if (isPaused) socketSend('pause')
          else socketSend('resume')
        }

        const createWebsocket = async () => {
          if (socketAbortController) socketAbortController.abort()
          socketAbortController = new AbortController()

          const onFatalError = (err: Error) => {
            // Remove the serverToken so that a new one will be created for the retry.
            this.uppy.setFileState(file.id, { serverToken: null })
            socketAbortController?.abort?.()
            reject(err)
          }

          // todo instead implement the ability for users to cancel / retry *currently uploading files* in the UI
          function resetActivityTimeout() {
            clearTimeout(activityTimeout)
            if (isPaused) return
            activityTimeout = setTimeout(() => {
              onFatalError(
                new Error('Timeout waiting for message from Companion socket'),
              )
            }, socketActivityTimeoutMs)
          }

          try {
            const reconnectWebsocket = async () =>
              new Promise((_, rejectSocket) => {
                socket = new WebSocket(`${host}/api/${token}`)

                resetActivityTimeout()

                socket.addEventListener('close', () => {
                  socket = undefined
                  rejectSocket(new Error('Socket closed unexpectedly'))
                })

                socket.addEventListener('error', (error) => {
                  this.uppy.log(
                    `Companion socket error ${JSON.stringify(
                      error,
                    )}, closing socket`,
                    'warning',
                  )
                  socket?.close() // will 'close' event to be emitted
                })

                socket.addEventListener('open', () => {
                  sendState()
                })

                socket.addEventListener('message', (e) => {
                  resetActivityTimeout()

                  try {
                    const { action, payload } = JSON.parse(e.data)

                    switch (action) {
                      case 'progress': {
                        emitSocketProgress(
                          this,
                          payload,
                          this.uppy.getFile(file.id),
                        )
                        break
                      }
                      case 'success': {
                        // payload.response is sent from companion for xhr-upload (aka uploadMultipart in companion),
                        // s3 multipart (aka uploadS3Multipart), and tus/transloadit (aka uploadTus) when the
                        // destination answers with a JSON body
                        // responseText is a string which may or may not be in JSON format
                        // this means that an upload destination of xhr or s3 multipart MUST respond with valid JSON
                        // to companion, or the JSON.parse will crash
                        const text = payload.response?.responseText

                        this.uppy.emit(
                          'upload-success',
                          this.uppy.getFile(file.id),
                          {
                            uploadURL: payload.url,
                            status: payload.response?.status ?? 200,
                            body: text ? (JSON.parse(text) as B) : undefined,
                          },
                        )
                        socketAbortController?.abort?.()
                        resolve()
                        break
                      }
                      case 'error': {
                        const { message } = payload.error
                        throw Object.assign(new Error(message), {
                          cause: payload.error,
                        })
                      }
                      default:
                        this.uppy.log(
                          `Companion socket unknown action ${action}`,
                          'warning',
                        )
                    }
                  } catch (err) {
                    onFatalError(toError(err))
                  }
                })

                const closeSocket = () => {
                  this.uppy.log(`Closing socket ${file.id}`)
                  clearTimeout(activityTimeout)
                  if (socket) socket.close()
                  socket = undefined
                }

                socketAbortController.signal.addEventListener('abort', () => {
                  closeSocket()
                })
              })

            await pRetry(reconnectWebsocket, {
              retries: retryCount,
              signal: socketAbortController.signal,
              onFailedAttempt: () => {
                if (socketAbortController.signal.aborted) return // don't log in this case
                this.uppy.log(`Retrying websocket ${file.id}`)
              },
            })
          } catch (err) {
            if (socketAbortController.signal.aborted) return
            onFatalError(toError(err))
          }
        }

        const pause = (newPausedState: boolean) => {
          if (!capabilities.resumableUploads) return

          isPaused = newPausedState
          if (socket) sendState()
        }

        const onFileRemove = (targetFile: UppyFile<M, B>) => {
          if (!capabilities.individualCancellation) return
          if (targetFile.id !== file.id) return
          socketSend('cancel')
          socketAbortController?.abort?.()
          this.uppy.log(`upload ${file.id} was removed`)
          resolve()
        }

        const onCancelAll = () => {
          socketSend('cancel')
          socketAbortController?.abort?.()
          this.uppy.log(`upload ${file.id} was canceled`)
          resolve()
        }

        const onFilePausedChange = (
          targetFile: UppyFile<M, B> | undefined,
          newPausedState: boolean,
        ) => {
          if (targetFile?.id !== file.id) return
          pause(newPausedState)
        }

        const onPauseAll = () => pause(true)
        const onResumeAll = () => pause(false)

        this.uppy.on('file-removed', onFileRemove)
        this.uppy.on('cancel-all', onCancelAll)
        this.uppy.on('upload-pause', onFilePausedChange)
        this.uppy.on('pause-all', onPauseAll)
        this.uppy.on('resume-all', onResumeAll)

        removeEventHandlers = () => {
          this.uppy.off('file-removed', onFileRemove)
          this.uppy.off('cancel-all', onCancelAll)
          this.uppy.off('upload-pause', onFilePausedChange)
          this.uppy.off('pause-all', onPauseAll)
          this.uppy.off('resume-all', onResumeAll)
        }

        signal.addEventListener('abort', () => {
          socketAbortController?.abort()
        })

        createWebsocket()
      })
    } finally {
      // @ts-expect-error used before defined
      removeEventHandlers?.()
    }
  }
}
