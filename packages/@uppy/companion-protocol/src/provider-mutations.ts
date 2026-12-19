/**
 * `POST /:provider/mutate/:operation`: changes to the files of a provider
 * that supports them (S3, Transloadit Storage), with the provider session's
 * `uppy-auth-token`. `test/wire/s3-mutate.json` has recorded examples.
 *
 * @experimental Like the file-management provider API in Companion and
 * `@uppy/core`. Released clients use it all the same, so it changes
 * additively too.
 *
 * Answers other than the ones below:
 * - 400 with a `ProviderUserErrorBody`, for a failure to show the user;
 * - 401 with `{ message }` when the session has to be reopened, or a bare
 *   `Unauthorized` (text/plain) without a valid `uppy-auth-token`;
 * - a bare `Bad Request` (text/plain) for a body that doesn't fit, or a
 *   provider without mutations, and a bare `Not Found` for an unknown
 *   operation.
 */

/** `POST /:provider/mutate/delete`, as JSON. Answered 204, without a body. */
export interface DeleteItemRequest {
  id: string
}

/** `POST /:provider/mutate/move`, as JSON. Answered with a `MutatedItem`. */
export interface MoveItemRequest {
  id: string
  /** The full id to move the item to, in the provider's own addressing. */
  destination: string
}

/**
 * `POST /:provider/mutate/create-folder`, as JSON. Answered with a
 * `MutatedItem`.
 */
export interface CreateFolderRequest {
  /** Missing, null or empty mean the root folder. */
  parentId?: string | null | undefined
  /** A folder name, not a path. */
  name: string
}

/** Where Companion put an item it moved or created. */
export interface MutatedItem {
  id: string
  /** `id` as a path segment, for the list endpoint. */
  requestPath: string
}
