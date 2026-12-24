/**
 * The codes of the user-facing errors Companion's providers report, as `code`
 * in a `ProviderUserErrorBody`. `@uppy/core` maps each to the locale string
 * describing it.
 *
 * Only ever add codes: Uppy versions in the field know the existing ones, and
 * show a generic message for codes they don't know.
 */
export type ProviderErrorCode =
  | 'S3_ALREADY_EXISTS'
  | 'S3_CONFLICT'
  | 'S3_DESTINATION_MUST_BE_FILE'
  | 'S3_FILE_TOO_LARGE_TO_MOVE'
  | 'S3_FOLDER_INTO_ITSELF'
  | 'S3_FOLDER_MOVE_NOT_SUPPORTED'
  | 'S3_FOLDER_NOT_EMPTY'
  | 'S3_INVALID_GRANT'
  | 'S3_INVALID_NAME'
  | 'S3_NOT_CONFIGURED'
  | 'S3_NOT_FOUND'
  | 'S3_OUTSIDE_ALLOWED_FOLDER'
  | 'S3_READ_ONLY_SESSION'
  | 'S3_REQUEST_FAILED'
  | 'S3_SELECTED_IN_OTHER_SESSION'
  | 'WEBDAV_CANNOT_CONNECT'
  | 'WEBDAV_INVALID_URL'
  | 'WEBDAV_LOGIN_FAILED'

/**
 * The body of the 400 response to a provider request that failed for a reason
 * to show the user.
 *
 * - `code`: a stable identifier of the failure (`S3_NOT_FOUND`), for every
 *   message Companion itself owns. Older Uppy versions read only `message`, so
 *   a code that replaces a message they used to show is sent together with
 *   that message. A client must expect codes it doesn't know: a newer
 *   Companion may send them.
 * - `message` alone: text shown verbatim, for what cannot have a code (an
 *   error forwarded from a provider's own API).
 *
 * See https://github.com/transloadit/uppy/issues/5436 for where this is going:
 * codes with typed metadata for every Companion error, not only provider ones.
 */
export type ProviderUserErrorBody =
  // `string & {}`: custom providers may report codes of their own.
  | { code: ProviderErrorCode | (string & {}); message?: string }
  | { message: string; code?: undefined }
