import type {
  CompanionInitOptions,
  S3ProviderOptions,
} from '../schemas/companion.js'

import crypto from 'node:crypto'
import fs from 'node:fs'
import { parseArgs } from 'node:util'

import mergeWith from 'lodash/mergeWith.js'
import z from 'zod'

import packageJson from '../../package.json' with { type: 'json' }
import { isRecord } from '../server/helpers/type-guards.js'
import * as utils from '../server/helpers/utils.js'
import logger from '../server/logger.js'
import { toKeyList } from '../server/provider/s3/grant.js'

/**
 * Tries to read the secret from a file if the according environment variable is set.
 * Otherwise it falls back to the standard secret environment variable.
 */
const getSecret = (baseEnvVar: string): string | undefined => {
  const secretFile = process.env[`${baseEnvVar}_FILE`]
  return secretFile
    ? fs.readFileSync(secretFile).toString()
    : process.env[baseEnvVar]
}

/**
 * Auto-generates server secret.
 */
export const generateSecret = (secretName: string): string => {
  logger.warn(
    `auto-generating server ${secretName} because none was specified`,
    'startup.secret',
  )
  return crypto.randomBytes(64).toString('hex')
}

const hasProtocol = (url: string): boolean => {
  return url.startsWith('https://') || url.startsWith('http://')
}

const companionProtocol = process.env['COMPANION_PROTOCOL'] || 'http'

/**
 * A comma-separated list of storage grant keys, so that a new key can be
 * rolled out while grants signed with the previous one still verify.
 */
const parseGrantKeys = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : toKeyList(value.split(',').map((key) => key.trim()))

function getCorsOrigins() {
  if (process.env['COMPANION_CLIENT_ORIGINS']) {
    switch (process.env['COMPANION_CLIENT_ORIGINS']) {
      case 'true':
        return true
      case 'false':
        return false
      case '*':
        return '*'

      default:
        return process.env['COMPANION_CLIENT_ORIGINS']
          .split(',')
          .map((url) =>
            hasProtocol(url) ? url : `${companionProtocol}://${url}`,
          )
    }
  }
  if (process.env['COMPANION_CLIENT_ORIGINS_REGEX']) {
    return new RegExp(process.env['COMPANION_CLIENT_ORIGINS_REGEX'])
  }
  return undefined
}

const s3Prefix = process.env['COMPANION_AWS_PREFIX'] || ''

/**
 * Default `getKey` for Companion standalone variant.
 */
const defaultStandaloneGetKey = (
  ...args: Parameters<typeof utils.defaultGetKey>
): string => `${s3Prefix}${utils.defaultGetKey(...args)}`

const aclSchema = z
  .enum([
    'authenticated-read',
    'aws-exec-read',
    'bucket-owner-full-control',
    'bucket-owner-read',
    'private',
    'public-read',
    'public-read-write',
  ])
  .optional()

const sseSchema = z
  .enum(['AES256', 'aws:fsx', 'aws:kms', 'aws:kms:dsse'])
  .optional()

type StandaloneCompanionOptions = Pick<
  CompanionInitOptions,
  | 'providerOptions'
  | 'preAuthSecret'
  | 'redisUrl'
  | 'redisOptions'
  | 'redisPubSubScope'
  | 'metrics'
  | 'loggerProcessName'
  | 'uploadUrls'
  | 's3'
  | 'enableUrlEndpoint'
  | 'enableGooglePickerEndpoint'
  | 'periodicPingUrls'
  | 'periodicPingInterval'
  | 'periodicPingStaticPayload'
  | 'periodicPingCount'
  | 'sendSelfEndpoint'
  | 'allowLocalUrls'
  | 'cookieDomain'
  | 'streamingUpload'
  | 'tusDeferredUploadLength'
  | 'maxFileSize'
  | 'maxFilenameLength'
  | 'chunkSize'
  | 'clientSocketConnectTimeout'
  | 'corsOrigins'
  | 'testDynamicOauthCredentials'
  | 'testDynamicOauthCredentialsSecret'
  | 'uploadHeaders'
> & {
  server: Omit<CompanionInitOptions['server'], 'host'> & {
    host: CompanionInitOptions['server']['host'] | undefined
  }
  secret: CompanionInitOptions['secret'] | undefined
  filePath: CompanionInitOptions['filePath'] | undefined
}

/**
 * Tells an allowlist entry that is a regular expression from one that is a
 * literal URL or hostname. Standalone config is strings all the way down --
 * env vars and JSON -- so a marker is the only way to express a pattern
 * without configuring Companion programmatically, and `^` is the marker
 * because neither a URL nor a hostname can start with one, and a pattern that
 * is not anchored there matches values that merely *contain* it, which is the
 * bypass this whole change is about
 * (https://github.com/transloadit/uppy/issues/6480).
 */
const isPattern = (value: string): boolean => value.startsWith('^')

/** Resolves an entry starting with `^` to a RegExp, tested as written. */
const parseAllowlistEntry = (entry: string): string | RegExp => {
  if (!isPattern(entry)) return entry
  try {
    return new RegExp(entry)
  } catch (cause) {
    throw new Error(
      `Invalid regular expression in allowlist entry "${entry}"`,
      {
        cause,
      },
    )
  }
}

/**
 * Splits a comma-separated allowlist. A value that is itself a pattern is not
 * split, so that a `{n,m}` quantifier survives.
 */
export const parseAllowlist = (value: string): (string | RegExp)[] =>
  (isPattern(value) ? [value] : value.split(',')).map(parseAllowlistEntry)

/** Resolves the pattern entries in an allowlist read from the JSON config file. */
const parseAllowlistArray = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map((entry) =>
        typeof entry === 'string' ? parseAllowlistEntry(entry) : entry,
      )
    : value

/**
 * Options of the S3 provider (browsing S3 from the Dashboard). Anything left
 * unset falls back to the `s3` upload block, so the provider can use its own
 * account, endpoint and credentials. The provider stays disabled until it has
 * either a bucket (single-tenant) or a grant key (multi-tenant).
 *
 * @experimental Part of the file-management provider API (S3, Transloadit
 * Storage): options, endpoints and methods will change incompatibly, also
 * in minor releases.
 */
const getS3ProviderOptionsFromEnv = (): S3ProviderOptions | undefined => {
  // A blank variable is an unset one (env files and compose templates list
  // variables they do not use), and an environment with none set leaves
  // `providerOptions.s3` out rather than present and blank.
  const env = (name: string): string | undefined =>
    process.env[`COMPANION_S3_PROVIDER_${name}`] || undefined
  const isConfigured = Object.keys(process.env).some(
    (name) => name.startsWith('COMPANION_S3_PROVIDER_') && process.env[name],
  )
  if (!isConfigured) return undefined

  const forcePathStyle = env('FORCE_PATH_STYLE')
  return {
    key: env('KEY'),
    secret: getSecret('COMPANION_S3_PROVIDER_SECRET') || undefined,
    region: env('REGION'),
    endpoint: env('ENDPOINT'),
    forcePathStyle: forcePathStyle ? forcePathStyle === 'true' : undefined,
    bucket: env('BUCKET'),
    prefix: env('PREFIX'),
    grantSecret: parseGrantKeys(
      getSecret('COMPANION_S3_PROVIDER_GRANT_SECRET'),
    ),
    // PEM arrives from the environment with literal `\n` escapes.
    grantPublicKey: parseGrantKeys(
      env('GRANT_PUBLIC_KEY')?.replace(/\\n/g, '\n'),
    ),
    acl: aclSchema.parse(env('ACL')),
    awsSse: sseSchema.parse(env('SSE')),
    awsSseKmsKeyId: env('SSE_KMS_KEY_ID'),
  }
}

/**
 * Loads the config from environment variables.
 */
const getConfigFromEnv = (): StandaloneCompanionOptions => {
  const s3ProviderOptions = getS3ProviderOptionsFromEnv()
  const uploadUrls = process.env['COMPANION_UPLOAD_URLS']
  const domains =
    process.env['COMPANION_DOMAINS'] || process.env['COMPANION_DOMAIN'] || null
  const validHosts = domains ? parseAllowlist(domains) : []

  return {
    providerOptions: {
      drive: {
        key: process.env['COMPANION_GOOGLE_KEY'],
        secret: getSecret('COMPANION_GOOGLE_SECRET'),
        credentialsURL: process.env['COMPANION_GOOGLE_KEYS_ENDPOINT'],
      },
      dropbox: {
        key: process.env['COMPANION_DROPBOX_KEY'],
        secret: getSecret('COMPANION_DROPBOX_SECRET'),
        credentialsURL: process.env['COMPANION_DROPBOX_KEYS_ENDPOINT'],
      },
      box: {
        key: process.env['COMPANION_BOX_KEY'],
        secret: getSecret('COMPANION_BOX_SECRET'),
        credentialsURL: process.env['COMPANION_BOX_KEYS_ENDPOINT'],
      },
      facebook: {
        key: process.env['COMPANION_FACEBOOK_KEY'],
        secret: getSecret('COMPANION_FACEBOOK_SECRET'),
        credentialsURL: process.env['COMPANION_FACEBOOK_KEYS_ENDPOINT'],
      },
      onedrive: {
        key: process.env['COMPANION_ONEDRIVE_KEY'],
        secret: getSecret('COMPANION_ONEDRIVE_SECRET'),
        credentialsURL: process.env['COMPANION_ONEDRIVE_KEYS_ENDPOINT'],
      },
      zoom: {
        key: process.env['COMPANION_ZOOM_KEY'],
        secret: getSecret('COMPANION_ZOOM_SECRET'),
        verificationToken: getSecret('COMPANION_ZOOM_VERIFICATION_TOKEN'),
        credentialsURL: process.env['COMPANION_ZOOM_KEYS_ENDPOINT'],
      },
      unsplash: {
        key: process.env['COMPANION_UNSPLASH_KEY'],
        secret: process.env['COMPANION_UNSPLASH_SECRET'],
      },
      // Browsing S3 from the Dashboard, which is a different feature from the
      // `s3` block below (uploading to S3), with its own credentials. Left out
      // entirely when nothing configures it.
      ...(s3ProviderOptions === undefined ? {} : { s3: s3ProviderOptions }),
    },
    s3: {
      key: process.env['COMPANION_AWS_KEY'],
      getKey: defaultStandaloneGetKey,
      secret: getSecret('COMPANION_AWS_SECRET'),
      bucket: process.env['COMPANION_AWS_BUCKET'],
      endpoint: process.env['COMPANION_AWS_ENDPOINT'],
      region: process.env['COMPANION_AWS_REGION'],
      useAccelerateEndpoint:
        process.env['COMPANION_AWS_USE_ACCELERATE_ENDPOINT'] === 'true',
      expires: parseInt(process.env['COMPANION_AWS_EXPIRES'] || '800', 10),
      acl: aclSchema.parse(process.env['COMPANION_AWS_ACL']),
      awsSse: sseSchema.parse(process.env['COMPANION_AWS_SSE']),
      awsSseKmsKeyId: process.env['COMPANION_AWS_SSE_KMS_KEY_ID'],
      forcePathStyle: process.env['COMPANION_AWS_FORCE_PATH_STYLE'] === 'true',
    },
    server: {
      host: process.env['COMPANION_DOMAIN'],
      protocol: companionProtocol,
      path: process.env['COMPANION_PATH'],
      implicitPath: process.env['COMPANION_IMPLICIT_PATH'],
      oauthDomain: process.env['COMPANION_OAUTH_DOMAIN'],
      validHosts,
    },
    enableUrlEndpoint: process.env['COMPANION_ENABLE_URL_ENDPOINT'] === 'true',
    enableGooglePickerEndpoint:
      process.env['COMPANION_ENABLE_GOOGLE_PICKER_ENDPOINT'] === 'true',
    periodicPingUrls: process.env['COMPANION_PERIODIC_PING_URLS']
      ? process.env['COMPANION_PERIODIC_PING_URLS'].split(',')
      : [],
    periodicPingInterval: process.env['COMPANION_PERIODIC_PING_INTERVAL']
      ? parseInt(process.env['COMPANION_PERIODIC_PING_INTERVAL'], 10)
      : undefined,
    periodicPingStaticPayload: process.env[
      'COMPANION_PERIODIC_PING_STATIC_JSON_PAYLOAD'
    ]
      ? JSON.parse(process.env['COMPANION_PERIODIC_PING_STATIC_JSON_PAYLOAD'])
      : undefined,
    periodicPingCount: process.env['COMPANION_PERIODIC_PING_COUNT']
      ? parseInt(process.env['COMPANION_PERIODIC_PING_COUNT'], 10)
      : undefined,
    filePath: process.env['COMPANION_DATADIR'],
    redisPubSubScope: process.env['COMPANION_REDIS_PUBSUB_SCOPE'],
    redisUrl: process.env['COMPANION_REDIS_URL'],
    //  redisOptions refers to https://redis.github.io/ioredis/index.html#RedisOptions
    redisOptions: (() => {
      try {
        if (!process.env['COMPANION_REDIS_OPTIONS']) {
          return undefined
        }
        return JSON.parse(process.env['COMPANION_REDIS_OPTIONS'])
      } catch (e) {
        logger.warn(e, 'COMPANION_REDIS_OPTIONS parse error')
      }
      return undefined
    })(),
    sendSelfEndpoint: process.env['COMPANION_SELF_ENDPOINT'],
    uploadUrls: uploadUrls ? parseAllowlist(uploadUrls) : null,
    secret: getSecret('COMPANION_SECRET'),
    preAuthSecret: getSecret('COMPANION_PREAUTH_SECRET'),
    allowLocalUrls: process.env['COMPANION_ALLOW_LOCAL_URLS'] === 'true',
    // cookieDomain is kind of a hack to support distributed systems. This should be improved but we never got so far.
    cookieDomain: process.env['COMPANION_COOKIE_DOMAIN'],
    streamingUpload: process.env['COMPANION_STREAMING_UPLOAD']
      ? process.env['COMPANION_STREAMING_UPLOAD'] === 'true'
      : undefined,
    tusDeferredUploadLength: process.env['COMPANION_TUS_DEFERRED_UPLOAD_LENGTH']
      ? process.env['COMPANION_TUS_DEFERRED_UPLOAD_LENGTH'] === 'true'
      : true,
    maxFileSize: process.env['COMPANION_MAX_FILE_SIZE']
      ? parseInt(process.env['COMPANION_MAX_FILE_SIZE'], 10)
      : undefined,
    maxFilenameLength: process.env['COMPANION_MAX_FILENAME_LENGTH']
      ? parseInt(process.env['COMPANION_MAX_FILENAME_LENGTH'], 10)
      : 500,
    chunkSize: process.env['COMPANION_CHUNK_SIZE']
      ? parseInt(process.env['COMPANION_CHUNK_SIZE'], 10)
      : undefined,
    clientSocketConnectTimeout: process.env[
      'COMPANION_CLIENT_SOCKET_CONNECT_TIMEOUT'
    ]
      ? parseInt(process.env['COMPANION_CLIENT_SOCKET_CONNECT_TIMEOUT'], 10)
      : undefined,
    metrics: process.env['COMPANION_HIDE_METRICS'] !== 'true',
    loggerProcessName: process.env['COMPANION_LOGGER_PROCESS_NAME'],
    corsOrigins: getCorsOrigins(),
    testDynamicOauthCredentials:
      process.env['COMPANION_TEST_DYNAMIC_OAUTH_CREDENTIALS'] === 'true',
    testDynamicOauthCredentialsSecret:
      process.env['COMPANION_TEST_DYNAMIC_OAUTH_CREDENTIALS_SECRET'],
    uploadHeaders: process.env['COMPANION_UPLOAD_HEADERS']
      ? JSON.parse(process.env['COMPANION_UPLOAD_HEADERS'])
      : undefined,
  }
}

const getConfigPath = (): string | undefined => {
  // Also handles `--config=path` and `-cpath`.
  const { config } = parseArgs({
    options: { config: { type: 'string', short: 'c' } },
    strict: false,
  }).values
  if (config === undefined) return process.env['COMPANION_CONFIG_FILE']
  // A bare flag parses as `true`, `--config=` as an empty string.
  if (typeof config !== 'string' || !config) {
    throw new Error('--config requires a config file path')
  }
  return config
}

const getConfigFromFile = () => {
  const path = getConfigPath()
  const inline = process.env['COMPANION_CONFIG_JSON']?.trim() || undefined
  if (path && inline !== undefined) {
    throw new Error(
      'Choose either a Companion config file or COMPANION_CONFIG_JSON',
    )
  }
  if (!path && inline === undefined) return {}

  const rawdata = path ? fs.readFileSync(path, 'utf8') : String(inline)
  let config: unknown
  try {
    config = JSON.parse(rawdata)
  } catch {
    // Parser errors can contain values from the configuration.
  }
  if (!isRecord(config)) {
    throw new Error(
      `Invalid Companion JSON configuration${path ? ` in ${path}` : ''}`,
    )
  }

  // JSON cannot hold a RegExp either, so patterns are resolved here too.
  config['uploadUrls'] = parseAllowlistArray(config['uploadUrls'])
  const server = config['server']
  if (isRecord(server) && server['validHosts'] != null) {
    server['validHosts'] = parseAllowlistArray(server['validHosts'])
  }
  return config
}

export const getCompanionOptions = (
  options?: CompanionInitOptions | undefined,
): CompanionInitOptions => {
  // Arrays replace instead of merging by index, so a list in the JSON (such
  // as `uploadUrls`) overrides the one from the environment.
  return mergeWith(
    {},
    getConfigFromEnv(),
    getConfigFromFile(),
    options,
    (_value: unknown, source: unknown) =>
      Array.isArray(source) ? source : undefined,
  )
  // This schema is intentionally tolerant and should not change runtime behavior.
}

export const buildHelpfulStartupMessage = (
  companionOptions: StandaloneCompanionOptions,
): string => {
  const buildURL = utils.getURLBuilder({
    server: companionOptions.server ?? {},
  })
  const callbackURLs: string[] = []
  if (companionOptions.providerOptions) {
    for (const providerName of Object.keys(companionOptions.providerOptions)) {
      callbackURLs.push(buildURL(`/${providerName}/redirect`, true))
    }
  }

  return `
Welcome to Companion v${packageJson.version}
===================================

Congratulations on setting up Companion! Thanks for joining our cause, you have taken
the first step towards the future of file uploading! We
hope you are as excited about this as we are!

While you did an awesome job on getting Companion running, this is just the welcome
message, so let's talk about the places that really matter:

- Be sure to add the following URLs as your Oauth redirect uris on their corresponding developer interfaces:
    ${callbackURLs.join(', ')}
- The URL ${buildURL('/metrics', true)} is available for  statistics to keep Companion running smoothly
- https://github.com/transloadit/uppy/issues - report your bugs here

So quit lollygagging, start uploading and experience the future!
`.trim()
}
