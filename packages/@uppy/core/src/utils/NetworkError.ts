export const NETWORK_ERROR_MESSAGE =
  'This looks like a network error, the endpoint might be blocked by an internet provider or a firewall.'

class NetworkError extends Error {
  public isNetworkError: true

  public request: null | XMLHttpRequest

  constructor(error: unknown, xhr: null | XMLHttpRequest = null) {
    super(NETWORK_ERROR_MESSAGE)

    this.cause = error
    this.isNetworkError = true
    this.request = xhr
  }
}

export default NetworkError
