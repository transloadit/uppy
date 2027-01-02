import type { StorageGrantClaims } from '@transloadit/utils'
import type {
  AsyncStore,
  Body,
  Meta,
  PartialTreeId,
  PluginTarget,
  UnknownProviderPlugin,
  UnknownProviderPluginState,
  Uppy,
  UppyFile,
} from '@uppy/core'
import type { CompanionPluginOptions } from '@uppy/core/companion-client'
import type {
  ProviderAction,
  ProviderBulkAction,
  ProviderToolbarAction,
} from '@uppy/core/provider-views'
import type { LocaleStrings } from '@uppy/core/utils'
// Load Dashboard's event augmentation without adding a runtime dependency.
import type {} from '@uppy/dashboard'

import {
  decodeStorageGrant,
  normalizeStorageGrantPrefix,
} from '@transloadit/utils'
import { UIPlugin, UserFacingApiError } from '@uppy/core'
import {
  defaultStorage,
  isAuthError,
  Provider,
} from '@uppy/core/companion-client'
import { ProviderViews } from '@uppy/core/provider-views'
import { ErrorWithCause } from '@uppy/core/utils'
// biome-ignore lint/style/useImportType: h is not a type
import { type ComponentChild, h } from '@uppy/core/utils/preact'

import packageJson from '../package.json' with { type: 'json' }
import { asFolderKey, splitKey } from './keys.js'
import locale from './locale.js'
import moveFolder, { deleteFolder } from './moveFolder.js'
import StorageIcon from './StorageIcon.js'

/** Unverified claims of a storage grant (the client only needs to *read* them). */
type S3GrantClaims = Pick<
  StorageGrantClaims,
  'bucket' | 'prefix' | 'scopes'
> & { exp?: number }

/** What a listing tells the client about the session it was served for. */
export type S3Session = {
  /** Bucket the session is browsing. */
  bucket: string
  /** Key prefix the session is rooted at: `''` or ending with `/`. */
  prefix: string
  /** Companion allows this session to change files. */
  canWrite: boolean
  /** Companion moves a whole folder itself; otherwise the client walks it. */
  supportsMoveFolder: boolean
}

/**
 * Reads the payload of a JWT grant without verifying it — verification is
 * Companion's job; the client only uses the claims to know what UI to show.
 */
function decodeGrant(grant: string): S3GrantClaims | null {
  return decodeStorageGrant(grant)
}

/** What a long write operation gets from `ProviderView.runWithProgress`. */
type OperationOptions = {
  signal: AbortSignal
  onProgress: (done: number, total: number) => void
}

class S3SimpleAuthProvider<M extends Meta, B extends Body> extends Provider<
  M,
  B
> {
  /** Mints a server-issued grant; set by the plugin when `getGrant` is configured. */
  getGrant?: () => Promise<string | { grant: string; storageContext?: string }>

  /** Called after a successful login with the grant it sent, if any. */
  onLogin?: (grant: string | undefined) => void

  /** Called with what every listing reports about the session. */
  onSession?: (session: S3Session) => void

  /** Called when the session ends (`logout()`), before the token is removed. */
  onLogout?: () => void

  /**
   * Called, after `onSession`, when a listing reports another bucket than the
   * one before it: a new session was opened without logging out (a renewed
   * grant for another bucket, a reconnect). Whatever it throws refuses that
   * listing, so its caller cannot merge it into what the old bucket listed.
   */
  onBucketChange?: () => void

  /**
   * Bucket of the session, as the latest listing reported it. Everything the
   * plugin still shows was listed in it: a listing reporting another one
   * starts the plugin over (`onBucketChange`).
   */
  #bucket: string | undefined

  /** True between a successful login and a logout: only then is a 401 an *expired* session. */
  #hasSession = false

  #regranting: Promise<void> | undefined

  /** Aborts everything belonging to the session that `logout()` ended. */
  #sessionAbort = new AbortController()

  #tokenWrites: Promise<void> = Promise.resolve()

  override async list<ResBody>(
    ...args: Parameters<Provider<M, B>['list']>
  ): Promise<ResBody> {
    const response = await super.list<ResBody>(...args)
    // The wire shape is `ProviderListResponse['session']` on the Companion side.
    const { session, username } = (response ?? {}) as {
      session?: Partial<S3Session>
      username?: unknown
    }
    // Defensive for a Companion that sends no session: the bucket is still
    // the username, and nothing may be changed.
    const bucket = session?.bucket ?? username
    const previous = this.#bucket
    if (typeof bucket === 'string') this.#bucket = bucket
    this.onSession?.({
      bucket: typeof bucket === 'string' ? bucket : '',
      prefix: session?.prefix ?? '',
      canWrite: session?.canWrite === true,
      supportsMoveFolder: session?.supportsMoveFolder === true,
    })
    if (previous !== undefined && previous !== this.#bucket)
      this.onBucketChange?.()
    return response
  }

  /**
   * A queued import outlives the session that selected it: pin the bucket the
   * file was listed in, so Companion can refuse to read the same key from
   * whatever bucket a later session happens to see. The plugin starts over
   * whenever the bucket changes, so every file it can still add was listed in
   * the current one.
   */
  override fileUrl(id: string): string {
    if (!this.#bucket)
      throw new Error('Browse the storage folder before selecting files.')
    const url = new URL(super.fileUrl(id))
    url.searchParams.set('bucket', this.#bucket)
    return url.href
  }

  /**
   * Serializes async token storage writes with logout's removal, so a late
   * write cannot resurrect the token of a session that ended in the meantime.
   */
  #queueTokenWrite(write: () => Promise<void>): Promise<void> {
    const queued = this.#tokenWrites.catch(() => {}).then(write)
    this.#tokenWrites = queued
    return queued
  }

  override async setAuthToken(token: string): Promise<void> {
    const signal = this.#sessionAbort.signal
    await this.#queueTokenWrite(async () => {
      signal.throwIfAborted()
      await super.setAuthToken(token)
    })
  }

  protected override async removeAuthToken(): Promise<void> {
    await this.#queueTokenWrite(() => super.removeAuthToken())
  }

  override async login({
    authFormData,
    uppyVersions = '',
    signal,
  }: {
    uppyVersions?: string
    authFormData: unknown
    signal: AbortSignal
  }) {
    if (this.#sessionAbort.signal.aborted)
      this.#sessionAbort = new AbortController()
    signal = AbortSignal.any([signal, this.#sessionAbort.signal])
    // The client cannot pick a bucket: it asks for a session, with a grant when
    // the integrator mints one, and Companion decides what it sees.
    const answer = isGrantForm(authFormData)
      ? authFormData
      : await this.getGrant?.().catch((cause: unknown) => {
          signal.throwIfAborted()
          if (cause instanceof UserFacingApiError) throw cause
          // Any other message is not for the user: show it as a failed
          // connection, like a failed request.
          throw new ErrorWithCause('Could not get a grant', { cause })
        })
    const form = typeof answer === 'string' ? { grant: answer } : answer
    const grant = form?.grant
    signal.throwIfAborted()
    const response = await this.post<{
      uppyAuthToken: string
      storageContextAccepted?: boolean
    }>(
      `${this.id}/simple-auth`,
      { form: form ?? {} },
      { qs: { uppyVersions }, signal },
    )
    signal.throwIfAborted()
    if (
      form?.storageContext !== undefined &&
      response.storageContextAccepted !== true
    ) {
      await this.removeAuthToken()
      throw new Error('Companion did not accept the Storage session context')
    }
    await this.setAuthToken(response.uppyAuthToken)
    signal.throwIfAborted()
    this.onLogin?.(grant)
    this.#hasSession = true
  }

  /**
   * Grants are short-lived: when Companion answers 401 mid-session, fetch a
   * fresh grant once and retry the request instead of bouncing the user to
   * the connect screen.
   */
  protected override async request<ResBody>(
    options: Parameters<Provider<M, B>['request']>[0],
  ): Promise<ResBody> {
    const sessionSignal = this.#sessionAbort.signal
    const signal = options.signal
      ? AbortSignal.any([options.signal, sessionSignal])
      : sessionSignal
    try {
      const result = await super.request<ResBody>({ ...options, signal })
      sessionSignal.throwIfAborted()
      return result
    } catch (err) {
      sessionSignal.throwIfAborted()
      // Without a session there is nothing to refresh: a 401 on the initial
      // listing is ProviderViews probing for one (only happens when the plugin
      // is not auto-connecting) and must reach it so the connect UI shows.
      if (
        !isAuthError(err) ||
        !this.getGrant ||
        (!this.#hasSession && !this.#regranting) ||
        options.path.endsWith('/simple-auth')
      ) {
        throw err
      }
      this.#regranting ??= this.#regrant(sessionSignal)
      await this.#regranting
      sessionSignal.throwIfAborted()
      return await super.request<ResBody>({ ...options, signal })
    }
  }

  /**
   * Many requests may fail at once; mint one grant for all of them. The
   * renewal is shared, so it must not inherit one caller's abort signal.
   */
  #regrant(sessionSignal: AbortSignal): Promise<void> {
    const renewal = (async () => {
      await this.removeAuthToken()
      sessionSignal.throwIfAborted()
      await this.login({
        authFormData: {},
        signal: new AbortController().signal,
      })
    })().finally(() => {
      if (this.#regranting === renewal) this.#regranting = undefined
    })
    return renewal
  }

  override async logout<ResBody>(): Promise<ResBody> {
    this.#sessionAbort.abort()
    this.#regranting = undefined
    this.#bucket = undefined
    this.#hasSession = false
    this.onLogout?.()
    await this.removeAuthToken()
    return {
      ok: true,
      revoked: true,
    } as unknown as ResBody
  }
}

const isGrantForm = (
  data: unknown,
): data is { grant: string; storageContext?: string } =>
  typeof data === 'object' &&
  data !== null &&
  typeof (data as { grant?: unknown }).grant === 'string'

/**
 * @experimental `@uppy/s3` is experimental: its options, behaviour and
 * Companion endpoints will change incompatibly, also in minor releases.
 */
export type S3Options<M extends Meta = Meta, B extends Body = Body> = Omit<
  CompanionPluginOptions,
  'locale'
> & {
  // Replaces the base option's, which accepts any key.
  locale?: LocaleStrings<typeof locale>
  /**
   * Manager mode: offer the built-in file changes (rename/move, delete, new
   * folder, bulk move/delete) when the session may write. Picker mode never
   * offers them: picking files is not changing them. Uploads a plugin adds
   * (Transloadit Storage's `storeUploads`) are governed by their own options.
   * Default: true.
   */
  enableActions?: boolean
  /** Extra per-item actions, appended to the built-in ones. */
  actions?: ProviderAction<M, B>[]
  /** Extra toolbar actions, appended to the built-in ones. */
  toolbarActions?: ProviderToolbarAction<M, B>[]
  /**
   * Connect without showing the connect screen whenever no Companion session
   * is stored yet. Default: true.
   */
  autoConnect?: boolean
  /**
   * Keep the browsing state (current folder, loaded tree) when the Dashboard
   * panel closes, instead of resetting to the root like pickers do. Useful for
   * management UIs that return to the same folder after an upload. Default: false.
   */
  keepStateOnClose?: boolean
  /**
   * Fetch a server-issued storage grant (a short-lived JWT your backend mints
   * after authenticating the user, scoped to a bucket, prefix and
   * `read`/`write`). The plugin connects with it automatically, hides the
   * mutation actions when the grant is read-only, and fetches a new one when
   * Companion reports the session expired.
   */
  getGrant?: () => Promise<string | { grant: string; storageContext?: string }>
  /**
   * 'picker' (default): rows are checkboxes and the selection is added to
   * Uppy; files can be browsed, not changed. 'manager' (file-library UIs,
   * until a dedicated file manager plugin replaces it): headless. Render it
   * with `useS3Manager`, where files can be renamed, moved and deleted; the
   * Dashboard panel renders nothing in this mode.
   */
  mode?: 'picker' | 'manager'
  /** Manager mode: extra bulk actions, appended to the built-in ones. */
  bulkActions?: ProviderBulkAction<M, B>[]
}

/** What the user typed as a path: trimmed, and relative (no leading `/`). */
const typedPath = (input: string | null): string | undefined =>
  input?.trim().replace(/^\/+/, '')

/** Progress labels of an operation on one item, or on several (bulk). */
const MOVE_PROGRESS = {
  files: 'movingFiles',
  items: 'movingItems',
  itemFiles: 'movingItemFiles',
} as const
const DELETE_PROGRESS = {
  files: 'deletingFiles',
  items: 'deletingItems',
  itemFiles: 'deletingItemFiles',
} as const

/**
 * Browse and manage an S3-compatible bucket through Companion's S3 provider.
 *
 * @experimental `@uppy/s3` is experimental: its options, behaviour and
 * Companion endpoints will change incompatibly, also in minor releases.
 */
export default class S3<M extends Meta, B extends Body>
  extends UIPlugin<S3Options<M, B>, M, B, UnknownProviderPluginState>
  implements UnknownProviderPlugin<M, B>
{
  static VERSION = packageJson.version

  /** Companion provider this plugin talks to; subclasses point at their own. */
  protected get providerName(): string {
    return 's3'
  }

  icon: () => h.JSX.Element

  provider: S3SimpleAuthProvider<M, B>

  view!: ProviderViews<M, B>

  storage: AsyncStore

  files: UppyFile<M, B>[]

  rootFolderId: string | null = null

  #autoConnectAttempted = false

  /** False until we know whether a Companion session is stored. */
  #sessionChecked = false

  /** Resolves once that check is done. */
  #sessionReady: Promise<void> | undefined

  /** Claims of the grant the current session was opened with, if any. */
  #grant: S3GrantClaims | null = null

  /** What the latest listing reported about the session; `undefined` until the first one. */
  #session: S3Session | undefined

  /** True when no usable Companion session is stored, so auto-connect must log in first. */
  #needsLogin = false

  constructor(uppy: Uppy<M, B>, opts: S3Options<M, B>) {
    super(uppy, opts)
    this.id = this.opts.id || 'S3'
    this.type = 'acquirer'
    this.files = []
    this.storage = this.opts.storage || defaultStorage

    this.defaultLocale = locale
    this.i18nInit()
    this.title = this.i18n('pluginNameS3')
    this.icon = () => <StorageIcon className="uppy-DashboardTab-iconS3" />

    this.provider = new S3SimpleAuthProvider(uppy, {
      companionUrl: this.opts.companionUrl,
      companionHeaders: this.opts.companionHeaders,
      companionKeysParams: this.opts.companionKeysParams,
      companionCookiesRule: this.opts.companionCookiesRule,
      provider: this.providerName,
      pluginId: this.id,
      supportsRefreshToken: false,
    })
    this.provider.getGrant = this.opts.getGrant
    this.provider.onLogin = (grant) => {
      this.#grant = grant === undefined ? null : decodeGrant(grant)
      this.#sessionUpdated()
    }
    this.provider.onSession = (session) => {
      this.#session = session
      this.#sessionUpdated()
    }
    this.provider.onLogout = () => {
      // Nothing from the ended session may inform the next one.
      this.#session = undefined
      this.#grant = null
      this.#needsLogin = true
      this.#sessionUpdated()
    }
    this.provider.onBucketChange = () => {
      throw this.#startOverInNewBucket()
    }

    this.render = this.render.bind(this)
  }

  /** How often the bucket changed under the plugin: a navigation started before must stop. */
  #bucketChanges = 0

  /**
   * Lets derived plugins discard state belonging to an ended or changed
   * session. Can be called more than once for one change.
   */
  protected onSessionChanged(): void {}

  /** The bucket and prefix the session is rooted at, as `#root` last saw them. */
  #lastRoot: string | undefined

  /** The bucket and prefix the session is rooted at, once known. */
  get #root(): string | undefined {
    const source = this.#grant ?? this.#session
    return (
      source && `${source.bucket}/${normalizeStorageGrantPrefix(source.prefix)}`
    )
  }

  /** Tells `onSessionChanged` when the root ends or changes. */
  #sessionUpdated(): void {
    const root = this.#root
    if (this.#lastRoot !== undefined && root !== this.#lastRoot)
      this.onSessionChanged()
    this.#lastRoot = root
    this.#applyActions()
  }

  /**
   * A listing reported another bucket than the one everything shown was listed
   * in. Nothing listed in the old bucket may be added, or opened, in the new
   * one, where the same key is another file: drop the loaded tree and the
   * selection, and list the root again. Returns the error that refuses the
   * listing, and tells the user why their selection is gone.
   */
  #startOverInNewBucket(): UserFacingApiError {
    this.#bucketChanges++
    // With a grant, `#root` follows the grant, so `#sessionUpdated` misses this.
    this.onSessionChanged()
    this.view.resetPluginState()
    // Still connected (the listing succeeded): no connect screen, and no
    // probing render, since the root is listed below.
    this.setPluginState({ authenticated: true, didFirstRender: true })
    // Once the refused listing's caller is done with it.
    setTimeout(() => {
      const { partialTree, loading } = this.getPluginState()
      // Removed meanwhile; an operation relists when it ends; or a listing
      // (a navigation started since) is already under way.
      if (!partialTree || loading || this.view.canCancelOperation) return
      const root = partialTree.find((node) => node.id === this.rootFolderId)
      if (root?.type === 'root' && !root.cached)
        void this.view.openFolder(this.rootFolderId)
    })
    return new UserFacingApiError(this.i18n('bucketChanged'))
  }

  /** The S3 object key behind a partial-tree item id (ids are URL-encoded keys). */
  static keyOf(id: string): string {
    return decodeURIComponent(id)
  }

  /**
   * Opens the folder at `key` (e.g. `docs/photos/`). With a grant, lists the
   * target directly and constructs its breadcrumbs from the scoped path. An
   * empty or missing target falls back to walking the parents and their pages,
   * so stale deep links still stop at the nearest existing folder. Returns false when a
   * segment no longer exists, or when the key is outside the session's root:
   * the view then stays where the walk got to (useful for restoring stale deep
   * links).
   */
  async openFolderPath(key: string | null): Promise<boolean> {
    await this.#sessionReady
    // This call owns the initial navigation even without a rendered panel:
    // prevent a later first render from reopening the root behind our back.
    this.#autoConnectAttempted = true
    this.setPluginState({ didFirstRender: true })
    await this.#settledListing()
    // One navigation, busy throughout: also between its listings, such as
    // while it pages through a parent.
    const release = this.view.holdLoading()
    try {
      return await this.#walkTo(key)
    } finally {
      release()
    }
  }

  async #walkTo(key: string | null): Promise<boolean> {
    if (!(await this.#ensureSession())) return false
    // The bucket changed under this walk: the plugin started over at the root.
    const bucketChanges = this.#bucketChanges
    const startedOver = () => this.#bucketChanges !== bucketChanges
    const root = this.rootPrefix
    const prefix = key ? asFolderKey(key) : root
    if (
      !prefix.startsWith(root) ||
      prefix.split('/').some((segment) => segment === '..' || segment === '.')
    ) {
      // A granted login no longer lists the root, so show it rather than an empty library.
      const rootFolder = this.getPluginState().partialTree.find(
        (node) => node.id === this.rootFolderId,
      )
      if (
        rootFolder?.type === 'root' &&
        !rootFolder.cached &&
        this.getPluginState().currentFolderId === this.rootFolderId
      )
        await this.view.openFolder(this.rootFolderId)
      return false
    }
    if (prefix !== root && this.#grant) {
      const folderId = encodeURIComponent(prefix)
      const before = this.getPluginState()
      const known = before.partialTree.some(
        (node) => node.type === 'folder' && node.id === folderId,
      )
      if (!known) {
        const partialTree = [...before.partialTree]
        let path = root
        let parentId: PartialTreeId = this.rootFolderId
        let checked = false
        for (const segment of prefix
          .slice(root.length)
          .split('/')
          .filter(Boolean)) {
          path += `${segment}/`
          const id = encodeURIComponent(path)
          const existing = partialTree.find((node) => node.id === id)
          if (existing?.type === 'folder')
            checked = existing.status === 'checked'
          if (!existing) {
            partialTree.push({
              type: 'folder',
              id,
              parentId,
              cached: false,
              nextPagePath: null,
              status: checked ? 'checked' : 'unchecked',
              data: { name: segment, icon: 'folder', isFolder: true },
              // no listing has included it yet
              unlisted: true,
            })
          }
          parentId = id
        }
        this.setPluginState({ partialTree })
      }
      await this.view.openFolder(folderId)
      // `before` was listed in the old bucket: never restore it.
      if (startedOver()) return false
      const state = this.getPluginState()
      // Object stores also return an empty listing for a nonexistent prefix. Only the parent
      // listing can distinguish that case from a genuinely empty folder.
      if (
        state.currentFolderId === folderId &&
        (known ||
          state.partialTree.some(
            (node) => node.type !== 'root' && node.parentId === folderId,
          ))
      )
        return true
      if (state.authenticated === false) return false
      this.setPluginState({
        partialTree: before.partialTree,
        currentFolderId: before.currentFolderId,
      })
    }
    await this.view.openFolder(this.rootFolderId)
    let path = root
    for (const segment of prefix
      .slice(root.length)
      .split('/')
      .filter(Boolean)) {
      if (startedOver()) return false
      path += `${segment}/`
      const folderId = encodeURIComponent(path)
      while (
        !this.getPluginState().partialTree.some(
          (node) => node.id === folderId && node.type === 'folder',
        )
      ) {
        if (!(await this.view.loadNextPage())) return false
      }
      await this.view.openFolder(folderId)
    }
    return !startedOver()
  }

  /**
   * Makes sure there is a working session whose root is known. The client has
   * nothing to fill in to connect: Companion (or the grant) decides which
   * bucket the session sees.
   */
  async #ensureSession(): Promise<boolean> {
    if (
      !this.getPluginState().authenticated &&
      this.#needsLogin &&
      !(await this.#connect(!this.opts.getGrant))
    )
      return false
    // Without a grant only a listing tells us which prefix the session is
    // rooted at, so make sure we have had one before judging a key.
    if (this.#grant || this.#session !== undefined) return true
    await this.view.openFolder(this.rootFolderId)
    if (this.#session !== undefined) return true
    // The stored session no longer works: open a new one, once.
    if (this.getPluginState().authenticated !== false) return false
    if (!(await this.#connect())) return false
    await this.view.openFolder(this.rootFolderId)
    return this.#grant !== null || this.#session !== undefined
  }

  /** Logs in, optionally leaving the first listing to the scoped deep-link navigation. */
  async #connect(listRoot = true): Promise<boolean> {
    await this.view.handleAuth({}, { skipInitialListing: !listRoot })
    return Boolean(this.getPluginState().authenticated)
  }

  /** Resolves once no listing request is in flight. */
  async #settledListing(): Promise<void> {
    if (!this.getPluginState().loading) return
    await new Promise<void>((resolve) => {
      const changed = () => {
        if (this.getPluginState().loading) return
        this.uppy.off('state-update', changed)
        resolve()
      }
      this.uppy.on('state-update', changed)
      changed()
    })
  }

  /**
   * Re-list the folder that is open — e.g. after uploads that happened
   * outside the browser panel (an app-owned upload modal). Busts the
   * folder cache, unlike openFolder().
   */
  async refreshListing(): Promise<void> {
    await this.view.refreshCurrentFolder()
  }

  builtInActions(): ProviderAction<M, B>[] {
    if (!this.#offersChanges) return []
    return [
      {
        id: 's3:rename',
        label: this.i18n('renameOrMove'),
        appliesTo: 'all',
        run: this.#withToast(async ({ item, view }) => {
          const key = S3.keyOf(item.id)
          const { parent, name, isFolder } = splitKey(key)
          const value = typedPath(
            await view.prompt({
              title: this.i18n('renameOrMoveTitle', { name }),
              label: this.i18n('renameOrMovePrompt'),
              defaultValue: name,
              confirmLabel: this.i18n('save'),
            }),
          )
          if (!value) return undefined
          // A bare name renames in place; a path is relative to the browsing
          // root the session is scoped to.
          const isMove = value.includes('/')
          const path = `${isMove ? this.rootPrefix : parent}${value}`
          const destination = isFolder ? asFolderKey(path) : path
          if (destination === key) return undefined
          await this.#runWithProgress(
            view,
            MOVE_PROGRESS,
            [key],
            (_, options) => this.#move(key, destination, options),
          )
          // Paths are shown as the user types them: relative to the root.
          return isMove
            ? this.i18n('itemMoved', {
                path: destination.slice(this.rootPrefix.length),
              })
            : this.i18n('itemRenamed', { name: value })
        }),
      },
      {
        id: 's3:delete',
        label: this.i18n('deleteItem'),
        danger: true,
        appliesTo: 'all',
        run: this.#withToast(async ({ item, view }) => {
          const key = S3.keyOf(item.id)
          const name = item.data.name ?? key
          const confirmed = await view.confirm({
            title: this.i18n('deleteConfirm', { name }),
            message: item.data.isFolder
              ? this.i18n('deleteFolderHint')
              : undefined,
            confirmLabel: this.i18n('deleteItem'),
            danger: true,
          })
          if (!confirmed) return undefined
          await this.#runWithProgress(
            view,
            DELETE_PROGRESS,
            [key],
            (_, options) => this.#delete(key, options),
          )
          return this.i18n('itemDeleted', { name })
        }),
      },
    ]
  }

  builtInToolbarActions(): ProviderToolbarAction<M, B>[] {
    if (!this.#offersChanges) return []
    return [
      {
        id: 's3:newFolder',
        label: this.i18n('newFolder'),
        run: this.#withToast(async ({ currentFolderId, view }) => {
          const name = (
            await view.prompt({
              title: this.i18n('newFolderTitle'),
              label: this.i18n('newFolderPrompt'),
              confirmLabel: this.i18n('create'),
            })
          )?.trim()
          if (!name) return undefined
          await this.provider.createFolder(
            currentFolderId ? S3.keyOf(currentFolderId) : null,
            name,
          )
          return this.i18n('folderCreated', { name })
        }),
      },
    ]
  }

  /** Bulk actions over the multi-selection in manager mode. */
  builtInBulkActions(): ProviderBulkAction<M, B>[] {
    if (!this.#offersChanges) return []
    return [
      {
        id: 's3:bulkMove',
        label: this.i18n('moveSelected'),
        run: this.#withToast(async ({ items, view }) => {
          const input = typedPath(
            await view.prompt({
              title: this.i18n('moveSelectedTitle', {
                smart_count: items.length,
              }),
              label: this.i18n('moveSelectedPrompt'),
              confirmLabel: this.i18n('move'),
            }),
          )
          if (input === undefined) return undefined
          // Typed destinations are relative to the browsing root.
          const folder = `${this.rootPrefix}${asFolderKey(input)}`
          // ProviderView hands us the top-most selected items only: moving a
          // folder covers everything under it.
          const keys = items.map((item) => S3.keyOf(item.id))
          await this.#runWithProgress(
            view,
            MOVE_PROGRESS,
            keys,
            (key, options) => {
              const { name, isFolder } = splitKey(key)
              return this.#move(
                key,
                `${folder}${name}${isFolder ? '/' : ''}`,
                options,
              )
            },
            { bulk: true },
          )
          return this.i18n('itemsMoved', { smart_count: keys.length })
        }),
      },
      {
        id: 's3:bulkDelete',
        label: this.i18n('deleteItem'),
        danger: true,
        run: this.#withToast(async ({ items, view }) => {
          const folders = items.filter((item) => item.data.isFolder).length
          const confirmed = await view.confirm({
            title: this.i18n('deleteSelectedConfirm', {
              smart_count: items.length,
            }),
            message: folders
              ? this.i18n('deleteSelectedFolderHint', { smart_count: folders })
              : undefined,
            confirmLabel: this.i18n('deleteItem'),
            danger: true,
          })
          if (!confirmed) return undefined
          await this.#runWithProgress(
            view,
            DELETE_PROGRESS,
            items.map((item) => S3.keyOf(item.id)),
            (key, options) => this.#delete(key, options),
            { bulk: true },
          )
          return this.i18n('itemsDeleted', { smart_count: items.length })
        }),
      },
    ]
  }

  /**
   * Files dropped on the panel join the Dashboard's uploads, as they would
   * when dropped anywhere else in it (they are not stored in the open folder).
   * See the Dashboard's `PickerPanelContent`.
   *
   * @experimental `@uppy/s3` is experimental: its options, behaviour and
   * Companion endpoints will change incompatibly, also in minor releases.
   */
  get acceptsFileDrops(): boolean {
    return this.opts.mode !== 'manager'
  }

  /** Both Companion and the grant must allow changes; nothing may before the first listing. */
  get canWrite(): boolean {
    return (
      (this.#session?.canWrite ?? false) &&
      (this.#grant?.scopes.includes('write') ?? true)
    )
  }

  /**
   * Whether the built-in file changes are offered: in manager mode only
   * (picking files is not changing them), unless turned off, and only where
   * the session may write.
   */
  get #offersChanges(): boolean {
    return (
      this.opts.mode === 'manager' &&
      this.opts.enableActions !== false &&
      this.canWrite
    )
  }

  /**
   * Root the session browses, which paths typed into the UI are relative to:
   * the grant's prefix, or what the latest listing reported. The server still
   * enforces it — this only decides what the UI builds.
   */
  get rootPrefix(): string {
    if (this.#grant) return normalizeStorageGrantPrefix(this.#grant.prefix)
    return this.#session?.prefix ?? ''
  }

  /**
   * Wraps an action's `run` so it only has to return the success toast; an
   * action that returns nothing did nothing (a cancelled prompt) and says so
   * with `false`, which keeps ProviderView from refreshing the listing. Errors
   * keep going through ProviderView.
   */
  #withToast<Context>(run: (context: Context) => Promise<string | undefined>) {
    return async (context: Context): Promise<false | undefined> => {
      const message = await run(context)
      if (!message) return false
      this.uppy.info(message, 'info', 3000)
      return undefined
    }
  }

  /**
   * Runs `op` on each key, one after the other, behind ProviderView's progress
   * screen. A folder reports its files as it goes; a bulk action also says
   * which of the items it is on.
   */
  #runWithProgress(
    view: ProviderViews<M, B>,
    labels: typeof MOVE_PROGRESS | typeof DELETE_PROGRESS,
    keys: string[],
    op: (key: string, options: OperationOptions) => Promise<void>,
    { bulk = false } = {},
  ): Promise<void> {
    return view.runWithProgress(async ({ signal, setProgress }) => {
      for (const [index, key] of keys.entries()) {
        const item = { item: index + 1, items: keys.length }
        if (bulk) {
          setProgress(
            this.i18n(labels.items, { done: item.item, total: item.items }),
          )
        }
        await op(key, {
          signal,
          onProgress: (done, total) =>
            setProgress(
              bulk
                ? this.i18n(labels.itemFiles, { ...item, done, total })
                : this.i18n(labels.files, { done, total }),
            ),
        })
      }
    })
  }

  /**
   * Moves one item. The generic S3 provider only moves files: a folder is a key
   * prefix, so the client walks it and moves its files one by one (see
   * `moveFolder`), unless the session reports that the backend moves whole
   * folders itself (Transloadit Storage does, preserving asset identity).
   */
  async #move(
    key: string,
    destination: string,
    { signal, onProgress }: OperationOptions,
  ): Promise<void> {
    if (key.endsWith('/')) {
      if (destination === key) return
      if (destination.startsWith(key)) {
        // The same message Companion would answer with.
        throw new UserFacingApiError(this.i18n('s3FolderIntoItself'))
      }
      if (!this.#session?.supportsMoveFolder) {
        await moveFolder({
          provider: this.provider,
          source: key,
          target: destination,
          signal,
          onProgress,
          log: this.#log,
        })
        return
      }
    }
    await this.provider.moveItem(key, destination, { signal })
  }

  /**
   * Deletes one item. Companion only deletes a folder once it is empty, so a
   * folder is walked and emptied first (see `deleteFolder`).
   */
  async #delete(
    key: string,
    { signal, onProgress }: OperationOptions,
  ): Promise<void> {
    if (!key.endsWith('/')) {
      await this.provider.deleteItem(key, { signal })
      return
    }
    await deleteFolder({
      provider: this.provider,
      folder: key,
      signal,
      onProgress,
      log: this.#log,
    })
  }

  /** (Re)compute the actions: the integrator's switch, and what the session may do. */
  #applyActions(): void {
    // The built-in lists decide what they offer (see `#offersChanges`): a
    // subclass may add actions that change nothing (e.g. download) or that
    // work in picker mode too (e.g. upload into the open folder).
    this.view.opts.actions = [
      ...this.builtInActions(),
      ...(this.opts.actions ?? []),
    ]
    this.view.opts.toolbarActions = [
      ...this.builtInToolbarActions(),
      ...(this.opts.toolbarActions ?? []),
    ]
    this.view.opts.bulkActions = [
      ...this.builtInBulkActions(),
      ...(this.opts.bulkActions ?? []),
    ]
    this.setPluginState({})
  }

  /** The view options that follow the plugin's own. */
  #viewOptions() {
    return { mode: this.opts.mode }
  }

  /** Applies changed options to the view and its actions right away. */
  override setOptions(newOpts: Partial<S3Options<M, B>>): void {
    const previousMode = this.opts.mode ?? 'picker'
    super.setOptions(newOpts)
    // Not installed yet: `install` reads the options.
    if (!this.view) return
    if ((this.opts.mode ?? 'picker') !== previousMode) {
      // A selection means something else in the other mode (picking vs a
      // bulk action), and picker mode has no detail item.
      this.view.cancelSelection()
      this.setPluginState({ detailItemId: undefined })
    }
    Object.assign(this.view.opts, this.#viewOptions())
    this.#syncResetOnClose()
    this.#applyActions()
  }

  /**
   * A picker starts over when the Dashboard panel closes. A headless manager
   * has no panel (closing another one must not wipe it), and
   * `keepStateOnClose` comes back to the same folder.
   */
  #syncResetOnClose(): void {
    this.uppy.off('dashboard:close-panel', this.view.resetPluginState)
    if (!this.opts.keepStateOnClose && this.opts.mode !== 'manager') {
      this.uppy.on('dashboard:close-panel', this.view.resetPluginState)
    }
  }

  /** Manager mode is headless (`useS3Manager`): no Dashboard tab or panel. */
  override mount<Me extends Meta, Bo extends Body>(
    target: PluginTarget<Me, Bo>,
    plugin: UIPlugin<any, Me, Bo>,
  ): HTMLElement {
    if (this.opts.mode !== 'manager') return super.mount(target, plugin)
    this.uppy.log(`[${this.id}] manager mode is headless: not mounted`)
    return this.el!
  }

  override install() {
    this.uppy.log(
      `[${this.id}] ${this.title} is experimental: expect breaking changes, also in minor releases.`,
      'warning',
    )
    this.view = new ProviderViews(this, {
      provider: this.provider,
      viewType: 'list',
      showTitles: true,
      showFilter: true,
      showBreadcrumbs: true,
      ...this.#viewOptions(),
    })
    this.#applyActions()
    this.#syncResetOnClose()

    const { target } = this.opts
    if (target) {
      this.mount(target, this)
    }

    this.#sessionReady = this.#checkStoredSession()
  }

  override uninstall() {
    this.view.tearDown()
    this.unmount()
  }

  override render(state: unknown): ComponentChild {
    if (!this.#sessionChecked) {
      return <div className="uppy-Provider-loading">{this.i18n('loading')}</div>
    }
    this.#maybeAutoConnect()
    return this.view.render(state)
  }

  /**
   * Find out whether a usable Companion session is stored, so auto-connect
   * knows whether it has to log in before the first listing.
   */
  async #checkStoredSession(): Promise<void> {
    const { getGrant } = this.opts
    try {
      const token = await this.storage.getItem(this.provider.tokenKey)
      if (getGrant) {
        // Grants are short-lived and scoped to whoever is logged in now: never
        // reuse a session persisted by an earlier visit.
        this.#needsLogin = true
        if (token) await this.provider.logout()
      } else {
        this.#needsLogin = !token
      }
    } catch (err) {
      this.#warn('could not check the stored session', err)
    }
    this.#sessionChecked = true
    // Re-render now that the view may proceed.
    this.setPluginState({})
  }

  /**
   * Connects on the first render instead of showing the connect screen.
   *
   * Without a stored session, this logs in before ProviderViews renders for
   * the first time: its first render probes for a session with an
   * unauthenticated listing — a 401 by design — which is wasted (and logged
   * by browsers) when we already know there is none and how to open one.
   * With a stored session, it only steps in once that session turned out to
   * be invalid after all.
   */
  #maybeAutoConnect(): void {
    if (
      this.#autoConnectAttempted ||
      this.opts.autoConnect === false ||
      // Headless: `useS3Manager` connects through `openFolderPath`.
      this.opts.mode === 'manager'
    )
      return
    if (!this.#needsLogin) {
      const { authenticated, didFirstRender } = this.getPluginState()
      if (!didFirstRender || authenticated !== false) return
    }
    this.#autoConnectAttempted = true
    // handleAuth lists the root itself: skip the probing render.
    if (this.#needsLogin) this.setPluginState({ didFirstRender: true })
    this.view
      .handleAuth({})
      .catch((err: unknown) => this.#warn('auto-connect failed', err))
  }

  #log = (message: string): void => this.uppy.log(`[S3] ${message}`)

  #warn(what: string, err: unknown): void {
    const reason = err instanceof Error ? err.message : String(err)
    this.uppy.log(`[S3] ${what}: ${reason}`, 'warning')
  }
}

declare module '@uppy/core' {
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    S3: S3<M, B>
  }
}
