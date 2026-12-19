import type { Session } from 'express-session'

import express from 'express'
import session from 'express-session'

import { expects as zoomExpects } from './fixtures/zoom.js'

const { localZoomKey, localZoomSecret, localZoomVerificationToken } =
  zoomExpects

const defaultEnv = {
  NODE_ENV: 'test',
  COMPANION_PORT: 3020,
  COMPANION_DOMAIN: 'localhost:3020',
  COMPANION_SELF_ENDPOINT: 'localhost:3020',
  COMPANION_HIDE_METRICS: 'false',
  COMPANION_HIDE_WELCOME: 'false',

  COMPANION_STREAMING_UPLOAD: 'true',
  COMPANION_TUS_DEFERRED_UPLOAD_LENGTH: 'true',
  COMPANION_ALLOW_LOCAL_URLS: 'false',

  COMPANION_PROTOCOL: 'http',
  COMPANION_DATADIR: './test/output',
  COMPANION_SECRET: 'secret',
  COMPANION_PREAUTH_SECRET: 'different secret',

  COMPANION_DROPBOX_KEY: 'dropbox_key',
  COMPANION_DROPBOX_SECRET: 'dropbox_secret',
  COMPANION_DROPBOX_KEYS_ENDPOINT: undefined,
  COMPANION_DROPBOX_SECRET_FILE: undefined,

  COMPANION_BOX_KEY: 'box_key',
  COMPANION_BOX_SECRET: 'box_secret',
  COMPANION_BOX_KEYS_ENDPOINT: undefined,
  COMPANION_BOX_SECRET_FILE: undefined,

  COMPANION_GOOGLE_KEY: 'google_key',
  COMPANION_GOOGLE_SECRET: 'google_secret',
  COMPANION_GOOGLE_KEYS_ENDPOINT: undefined,
  COMPANION_GOOGLE_SECRET_FILE: undefined,

  COMPANION_FACEBOOK_KEY: 'facebook_key',
  COMPANION_FACEBOOK_SECRET: 'facebook_secret',
  COMPANION_FACEBOOK_KEYS_ENDPOINT: undefined,

  COMPANION_ZOOM_KEY: localZoomKey,
  COMPANION_ZOOM_SECRET: localZoomSecret,
  COMPANION_ZOOM_VERIFICATION_TOKEN: localZoomVerificationToken,
  COMPANION_ZOOM_KEYS_ENDPOINT: undefined,
  COMPANION_ZOOM_SECRET_FILE: undefined,
  COMPANION_ZOOM_VERIFICATION_TOKEN_FILE: undefined,

  COMPANION_PATH: '',

  COMPANION_PERIODIC_PING_URLS: '',
  COMPANION_PERIODIC_PING_INTERVAL: '',
  COMPANION_PERIODIC_PING_COUNT: '',
  COMPANION_PERIODIC_PING_STATIC_JSON_PAYLOAD: '',

  COMPANION_CLIENT_SOCKET_CONNECT_TIMEOUT: '',

  COMPANION_ENABLE_URL_ENDPOINT: 'true',

  COMPANION_CLIENT_ORIGINS: 'true',

  COMPANION_OAUTH_DOMAIN: '',

  COMPANION_AWS_KEY: '',
  COMPANION_AWS_SECRET: '',
  COMPANION_AWS_REGION: '',
  COMPANION_AWS_BUCKET: '',
  COMPANION_AWS_SSE: undefined,
  COMPANION_AWS_SSE_KMS_KEY_ID: undefined,
} satisfies Record<string, string | number | undefined>

/** Sets `env`; a null or undefined value unsets the variable. */
function updateEnv(
  env: Record<string, string | number | null | undefined>,
): void {
  for (const key of Object.keys(env)) {
    const value = env[key]
    if (value == null) delete process.env[key]
    else process.env[key] = String(value)
  }
}

export const setDefaultEnv = () => updateEnv(defaultEnv)

export const grantToken = 'fake token'

type MockSession = Session & { mockCallbackSeeded?: boolean }

type StandaloneOptions = Parameters<
  typeof import('../dist/standalone/index.js')['default']
>[0]

export const getServerWithEmitter = async (
  extraEnv: Record<string, string | number | null | undefined> = {},
  /** Merged over the options Companion reads from the environment. */
  options?: StandaloneOptions,
) => {
  const { default: standalone } = await import('../dist/standalone/index.js')

  const env = {
    ...defaultEnv,
    ...extraEnv,
  }

  updateEnv(env)

  const authServer = express()

  authServer.use(
    session({ secret: 'grant', resave: true, saveUninitialized: true }),
  )
  // Like Grant, one OAuth exchange per session sets one response.
  authServer.all('{*splat}/callback', (req, _res, next) => {
    const session: MockSession | undefined = req.session
    if (session && !session.mockCallbackSeeded) {
      session.mockCallbackSeeded = true
      session.grant = {
        ...session.grant,
        response: { access_token: grantToken },
      }
    }
    next()
  })
  authServer.all(
    ['{*splat}/send-token', '{*splat}/redirect'],
    (req, _res, next) => {
      const state =
        typeof req.query['state'] === 'string' ? req.query['state'] : null
      const session: MockSession | undefined = req.session
      if (session) {
        const grant = {
          ...session.grant,
          dynamic: { state: state ?? 'non-empty-value' },
        }
        // A test that calls send-token directly stands in for the callback
        // that would have minted the token in this session.
        const token = req.query['uppyAuthToken']
        if (!session.mockCallbackSeeded && typeof token === 'string') {
          grant.pendingAuthToken = token
        }
        session.grant = grant
      }
      next()
    },
  )

  const { app, emitter } = standalone(options)
  authServer.use(app)
  return { server: authServer, emitter }
}

export const getServer = async (
  extraEnv?: Record<string, string | number | null | undefined> | undefined,
  options?: StandaloneOptions,
) => {
  const { server } = await getServerWithEmitter(extraEnv, options)
  return server
}
