import type { GrantProvider } from 'grant'

import { isRecord } from '../server/helpers/type-guards.js'

export type GrantProviderStaticConfig = Pick<
  GrantProvider,
  | 'state'
  | 'authorize_url'
  | 'access_url'
  | 'oauth'
  | 'scope_delimiter'
  | 'callback'
  | 'custom_params'
> & {
  dynamic?: string[]
  transport?: 'session' | 'state' | undefined // more specific types
  custom_params?: Record<string, string> | undefined // we want more specific types than grant's `any`
  scope?: string[] | undefined
}
export type GrantStaticConfig = Record<string, GrantProviderStaticConfig>

const defaults = {
  transport: 'session',
  state: true, // Enable CSRF check
} satisfies GrantProviderStaticConfig

export default function grantConfig(): GrantStaticConfig {
  return {
    // we need separate auth providers because scopes are different,
    // and because it would be a too big rewrite to allow reuse of the same provider.
    googledrive: {
      ...defaults,
      // access_type: offline is needed in order to get refresh tokens.
      // prompt: 'consent' is needed because sometimes a user will get stuck in an authenticated state where we will
      // receive no refresh tokens from them. This seems to be happen when running on different subdomains.
      // therefore to be safe that we always get refresh tokens, we set this.
      // https://stackoverflow.com/questions/10827920/not-receiving-google-oauth-refresh-token/65108513#65108513
      custom_params: { access_type: 'offline', prompt: 'consent' },

      // copied from https://github.com/simov/grant/blob/master/config/oauth.json
      authorize_url: 'https://accounts.google.com/o/oauth2/v2/auth',
      access_url: 'https://oauth2.googleapis.com/token',
      oauth: 2,
      scope_delimiter: ' ',
      state: true,
      callback: '/drive/callback',
      scope: ['https://www.googleapis.com/auth/drive.readonly'],
    },
    dropbox: {
      ...defaults,
      authorize_url: 'https://www.dropbox.com/oauth2/authorize',
      access_url: 'https://api.dropbox.com/oauth2/token',
      callback: '/dropbox/callback',
      // Dropbox takes space-separated scopes; Grant defaults to commas.
      scope_delimiter: ' ',
      custom_params: { token_access_type: 'offline' },
    },
    box: {
      ...defaults,
      authorize_url: 'https://account.box.com/api/oauth2/authorize',
      access_url: 'https://api.box.com/oauth2/token',
      callback: '/box/callback',
    },
    facebook: {
      ...defaults,
      scope: ['email', 'user_photos'],
      callback: '/facebook/callback',
    },
    // for onedrive
    microsoft: {
      ...defaults,
      scope: ['files.read.all', 'offline_access', 'User.Read'],
      callback: '/onedrive/callback',
    },
    zoom: {
      ...defaults,
      authorize_url: 'https://zoom.us/oauth/authorize',
      access_url: 'https://zoom.us/oauth/token',
      callback: '/zoom/callback',
    },
  }
}

/** Fields that must stay Grant's own random values: its CSRF and OIDC checks. */
const nonDynamicFields = new Set(['state', 'nonce'])

/**
 * A copy of a provider's Grant config whose `dynamic`, and that of each of its
 * `overrides`, is a list of fields without `state` and `nonce`. Grant merges
 * the input it stores for /connect, which always holds the `state` Companion
 * passes, into the config for every field `dynamic` lists (all of them for
 * `true`), so listing these would replace Grant's random values with the
 * request's. `warn` is called for each config that had to change.
 */
export function sanitizeGrantDynamic<T>(
  name: string,
  config: T,
  warn: (message: string) => void,
): T {
  if (!isRecord(config)) return config
  let result: Record<string, unknown> = config
  const { dynamic, overrides } = config
  if (dynamic != null) {
    const fields = Array.isArray(dynamic)
      ? dynamic.filter(
          (field): field is string =>
            typeof field === 'string' && !nonDynamicFields.has(field),
        )
      : []
    if (!Array.isArray(dynamic) || fields.length !== dynamic.length) {
      // `false` is Grant's own way to say none
      if (dynamic !== false) {
        warn(
          `Grant config ${name} sets \`dynamic: ${JSON.stringify(dynamic)}\`, which Companion treats as \`dynamic: ${JSON.stringify(fields)}\`: list the fields to accept, without \`state\` and \`nonce\``,
        )
      }
      result = { ...result, dynamic: fields }
    }
  }
  // Grant reads overrides with Object.keys, so a list works too (as `0`, `1`...)
  if (typeof overrides === 'object' && overrides !== null) {
    const entries = Object.entries(overrides)
    const sanitized = entries.map(([key, override]) => [
      key,
      sanitizeGrantDynamic(`${name}.overrides.${key}`, override, warn),
    ])
    if (sanitized.some(([, override], i) => override !== entries[i]?.[1]))
      result = { ...result, overrides: Object.fromEntries(sanitized) }
  }
  return result as T
}
