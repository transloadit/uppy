import type { ProviderErrorCode } from '@uppy/companion-protocol'

import { ProviderUserError } from './error.js'

/**
 * A user-facing failure, reported by code; the browser translates it. Pass
 * `message` too when the code replaces a message older Uppy versions showed
 * verbatim: they read only `message`.
 */
export const userError = (
  code: ProviderErrorCode,
  message?: string,
): ProviderUserError =>
  new ProviderUserError(message === undefined ? { code } : { code, message })
