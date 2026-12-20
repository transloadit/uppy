import type Uppy from '../Uppy.js'
import type { Body, Meta } from '../utils/UppyFile.js'

import locale from '../locale.js'
import { isErrorLike } from '../utils/toError.js'

type LocaleKey = keyof (typeof locale)['strings']

/**
 * The error codes Companion reports (`{ code }` in an error body), each mapped to
 * the locale string that describes it to the user.
 *
 * TODO: derive the codes from `@uppy/companion` (`ProviderErrorCode`) instead of
 * mirroring them, once the monorepo's tsconfig lets client packages import
 * its types.
 */
const companionErrorLocaleKeys = {
  S3_ALREADY_EXISTS: 's3AlreadyExists',
  S3_CONFLICT: 's3Conflict',
  S3_DESTINATION_MUST_BE_FILE: 's3DestinationMustBeFile',
  S3_FILE_TOO_LARGE_TO_MOVE: 's3FileTooLargeToMove',
  S3_FOLDER_INTO_ITSELF: 's3FolderIntoItself',
  S3_FOLDER_MOVE_NOT_SUPPORTED: 's3FolderMoveNotSupported',
  S3_FOLDER_NOT_EMPTY: 's3FolderNotEmpty',
  S3_INVALID_GRANT: 's3InvalidGrant',
  S3_INVALID_NAME: 's3InvalidName',
  S3_NOT_CONFIGURED: 's3NotConfigured',
  S3_NOT_FOUND: 's3NotFound',
  S3_OUTSIDE_ALLOWED_FOLDER: 's3OutsideAllowedFolder',
  S3_READ_ONLY_SESSION: 's3ReadOnlySession',
  S3_REQUEST_FAILED: 's3RequestFailed',
  S3_SELECTED_IN_OTHER_SESSION: 's3SelectedInOtherSession',
  URL_CANNOT_CONNECT: 'urlCannotConnect',
  WEBDAV_CANNOT_CONNECT: 'webdavCannotConnect',
  WEBDAV_INVALID_URL: 'webdavInvalidUrl',
  WEBDAV_LOGIN_FAILED: 'webdavLoginFailed',
} as const satisfies Record<string, LocaleKey>

export type CompanionErrorCode = keyof typeof companionErrorLocaleKeys

/**
 * Translate URL_CANNOT_CONNECT for a file source, or return undefined for
 * unrelated errors. Check the name because the client can use another Core copy.
 */
export function getUrlErrorMessage<M extends Meta, B extends Body>(
  error: unknown,
  uppy: Uppy<M, B>,
  source?: string,
): string | undefined {
  if (
    !isErrorLike(error) ||
    error.name !== 'UserFacingApiError' ||
    !('code' in error) ||
    error.code !== 'URL_CANNOT_CONNECT'
  )
    return undefined

  // Check each locale before merging defaults. A global English string must
  // not mask Link's translated failedToFetch.
  const plugin = source ? uppy.getPlugin(source) : undefined
  for (const strings of [
    plugin?.opts.locale?.strings,
    uppy.opts.locale?.strings,
  ]) {
    for (const key of ['urlCannotConnect', 'failedToFetch']) {
      const message = strings?.[key]
      if (typeof message === 'string' && message.trim()) return message
    }
  }
  // The merged locale can still contain the empty override.
  return locale.strings.urlCannotConnect
}

/**
 * What to show the user for a `UserFacingApiError`: the code's locale string
 * when this version knows the code, the verbatim `message` otherwise, and the
 * generic Companion failure when there is only a code it does not know
 * (the request client puts the code in `message` then).
 */
export function describeCompanionError(
  i18n: (key: string) => string,
  error: { code?: string | undefined; message: string },
): string {
  const { code } = error
  if (code && Object.hasOwn(companionErrorLocaleKeys, code))
    return i18n(companionErrorLocaleKeys[code as CompanionErrorCode])
  if (code && error.message === code) return i18n('companionError')
  return error.message
}
