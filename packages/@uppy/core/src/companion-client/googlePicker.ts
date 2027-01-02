import type { AsyncStore, Uppy, UppyEventMap } from '../index.js'
import type { Meta } from '../utils/index.js'
import type { CompanionPluginOptions, RequestClientOptions } from './index.js'

import { defaultStorage } from './defaultStorage.js'

export type GooglePickerType = 'drive' | 'photos'

// https://developers.google.com/photos/picker/reference/rest/v1/mediaItems
// Note that the google api doc is not correct, hence some things are optional here but not in their docs
export interface MediaItemBase {
  id: string
  createTime: string
}

interface MediaFileMetadataBase {
  width: number
  height: number
}

interface MediaFileBase {
  baseUrl: string
  mimeType: string
  filename: string
}

export interface VideoMediaItem extends MediaItemBase {
  type: 'VIDEO'
  mediaFile: MediaFileBase & {
    mediaFileMetadata: MediaFileMetadataBase & {
      videoMetadata: {
        cameraMake?: string
        cameraModel?: string
        fps?: number
        processingStatus: 'UNSPECIFIED' | 'PROCESSING' | 'READY' | 'FAILED'
      }
    }
  }
}

export interface PhotoMediaItem extends MediaItemBase {
  type: 'PHOTO'
  mediaFile: MediaFileBase & {
    mediaFileMetadata: MediaFileMetadataBase & {
      photoMetadata?: {
        cameraMake?: string
        cameraModel?: string
        focalLength?: number
        apertureFNumber?: number
        isoEquivalent?: number
        exposureTime?: string
      }
    }
  }
}

export interface UnspecifiedMediaItem extends MediaItemBase {
  type: 'TYPE_UNSPECIFIED'
  mediaFile: MediaFileBase & {
    mediaFileMetadata: MediaFileMetadataBase
  }
}

export type MediaItem = VideoMediaItem | PhotoMediaItem | UnspecifiedMediaItem

// https://developers.google.com/photos/picker/reference/rest/v1/sessions
export interface PickingSession {
  id: string
  pickerUri: string
  pollingConfig: {
    pollInterval: string
    timeoutIn: string
  }
  expireTime: string
  mediaItemsSet: boolean
}

export interface PickedItemBase {
  id: string
  // The Google Picker only guarantees these for some view types (Drive documents have them,
  // but e.g. the Photos, Upload and YouTube views don't), so treat them as optional and let
  // Uppy/Companion fall back when they're missing.
  // https://developers.google.com/workspace/drive/picker/reference/picker.documentobject.mimetype
  mimeType?: string
  name?: string
}

export interface PickedDriveItem extends PickedItemBase {
  platform: 'drive'
}

export interface PickedPhotosItem extends PickedItemBase {
  platform: 'photos'
  url: string
  metadata?: Record<string, string | number> // I think string and number is OK in Companion
}

export type PickedItem = PickedPhotosItem | PickedDriveItem

type PickerType = 'drive' | 'photos'

const getAuthHeader = (token: string) => ({
  authorization: `Bearer ${token}`,
})

const GOOGLE_IDENTITY_SERVICES_URL = 'https://accounts.google.com/gsi/client'
const injectedScripts = new Set<string>()
let driveApiLoaded = false

// Remounting a picker creates a new controller, but its storage can still have
// a token write in flight from the previous controller.
const tokenWrites = new WeakMap<AsyncStore, Map<string, Promise<void>>>()

// https://stackoverflow.com/a/39008859/6519037
async function injectScript(src: string) {
  if (injectedScripts.has(src)) return

  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.addEventListener('load', () => resolve())
    script.addEventListener('error', (e) => reject(e.error))
    document.head.appendChild(script)
  })
  injectedScripts.add(src)
}

async function ensureScriptsInjected(pickerType: PickerType): Promise<void> {
  await Promise.all([
    injectScript(GOOGLE_IDENTITY_SERVICES_URL),
    (async () => {
      await injectScript('https://apis.google.com/js/api.js')

      if (pickerType === 'drive' && !driveApiLoaded) {
        await new Promise<void>((resolve) =>
          gapi.load('client:picker', () => resolve()),
        )
        await gapi.client.load(
          'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest',
        )
        driveApiLoaded = true
      }
    })(),
  ])
}

async function isTokenValid(
  accessToken: string,
  signal: AbortSignal | undefined,
) {
  const response = await fetch(
    `https://www.googleapis.com/oauth2/v1/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
    { signal },
  )
  if (response.ok) return true
  if (response.status === 401) return false
  if (response.status === 400) {
    const body = await response.json().catch(() => null)
    if (body?.error === 'invalid_token') return false
  }
  throw new Error(`Failed to validate Google Drive token: ${response.status}`)
}

async function authorize({
  pickerType,
  clientId,
  prompt = '',
}: {
  pickerType: PickerType
  clientId: string
  prompt?: '' | 'consent' | 'select_account'
}): Promise<string> {
  const response = await new Promise<google.accounts.oauth2.TokenResponse>(
    (resolve, reject) => {
      const scopes =
        pickerType === 'drive'
          ? ['https://www.googleapis.com/auth/drive.file']
          : ['https://www.googleapis.com/auth/photospicker.mediaitems.readonly']

      const tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: scopes.join(' '),
        // Previously granted scopes like YouTube can conflict with the picker scope.
        include_granted_scopes: false,
        callback: resolve,
        error_callback: reject,
      })

      tokenClient.requestAccessToken({ prompt })
    },
  )

  if (response.error) {
    throw new Error(`OAuth2 error: ${response.error}`)
  }
  if (!response.access_token) throw new Error('Missing Google access token')
  return response.access_token
}

async function doLogout(accessToken: string): Promise<void> {
  if (typeof google === 'undefined' || !google.accounts?.oauth2) {
    await injectScript(GOOGLE_IDENTITY_SERVICES_URL)
  }
  await new Promise<void>((resolve) =>
    google.accounts.oauth2.revoke(accessToken, resolve),
  )
}

export class InvalidTokenError extends Error {
  constructor() {
    super('Invalid or expired token')
    this.name = 'InvalidTokenError'
  }
}

async function handleDocObjectRecursively({
  doc,
  token,
  signal,
}: {
  doc: {
    id: string
    name?: string
    mimeType?: string
    shortcutDetails?: { targetMimeType: string }
  }
  token: string
  signal?: AbortSignal
}): Promise<PickedDriveItem[]> {
  if (doc.mimeType === 'application/vnd.google-apps.shortcut') {
    if (
      doc.shortcutDetails?.targetMimeType ===
      'application/vnd.google-apps.folder'
    ) {
      // If we were to recurse into shortcuts to folders, it could get a bit crazy. We could end up picking things outside of the user's intended scope as well as infinite loops
      // If we were to just pass it through as-is, Companion would not be able to download it, so we just ignore it entirely
      return []
    }
    // for other shortcut types, we just treat them as normal files and pass them to Companion to resolve
    return [
      {
        platform: 'drive',
        id: doc.id,
        name: doc.name,
        mimeType: doc.mimeType,
      },
    ]
  }
  if (doc.mimeType !== 'application/vnd.google-apps.folder') {
    return [
      {
        platform: 'drive',
        id: doc.id,
        name: doc.name,
        mimeType: doc.mimeType,
      },
    ]
  }

  const headers = getAuthHeader(token)
  const items: PickedDriveItem[] = []
  let pageToken: string | undefined

  do {
    const params = new URLSearchParams({
      q: `'${doc.id.replace(/'/g, "\\'")}' in parents and trashed = false`,
      fields:
        'nextPageToken, files(id, name, mimeType, shortcutDetails(targetMimeType))',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
      pageSize: '1000',
      ...(pageToken && { pageToken }),
    })
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      { headers, signal },
    )

    if (!res.ok) {
      throw new Error(
        `Failed to list folder contents for '${doc.name}' (${doc.id}): ${res.status} ${res.statusText}`,
      )
    }
    const json: { nextPageToken?: string; files: PickedItemBase[] } =
      await res.json()
    pageToken = json.nextPageToken

    for (const file of json.files) {
      items.push(
        ...(await handleDocObjectRecursively({ doc: file, token, signal })),
      )
    }
  } while (pageToken)

  return items
}

// Google's Picker calls back with a "loaded" action once its iframe is ready. If it fails to load
// (e.g. third-party cookies blocked), it shows an error page without a close button that blocks the
// whole page, and never calls back. So if we don't hear from it in time, we close it ourselves.
const DRIVE_PICKER_LOAD_TIMEOUT_MS = 15_000

async function showDrivePicker({
  token,
  apiKey,
  appId,
  onFilesPicked,
  signal,
  beginLoading,
  onError,
  onPickerFailed,
}: {
  token: string
  apiKey: string
  appId: string
  onFilesPicked: (files: PickedItem[], accessToken: string) => void
  signal: AbortSignal | undefined
  beginLoading: () => () => void
  onError: (err: unknown) => void
  onPickerFailed: () => void
}): Promise<void> {
  // google drive picker will crash hard if given an invalid token, so we need to check it first
  // https://github.com/transloadit/uppy/pull/5443#pullrequestreview-2452439265
  if (!(await isTokenValid(token, signal))) {
    throw new InvalidTokenError()
  }

  signal?.throwIfAborted()

  const onPicked = async (picked: google.picker.ResponseObject) => {
    if (picked.action !== google.picker.Action.PICKED) return

    const endPickLoading = beginLoading()
    signal?.addEventListener('abort', endPickLoading, { once: true })
    try {
      const results: PickedDriveItem[] = []
      for (const doc of picked.docs ?? []) {
        results.push(
          ...(await handleDocObjectRecursively({ doc, token, signal })),
        )
      }
      if (!signal?.aborted) onFilesPicked(results, token)
    } catch (err) {
      if (!signal?.aborted) onError(err)
    } finally {
      signal?.removeEventListener('abort', endPickLoading)
      endPickLoading()
    }
  }

  const picker = new google.picker.PickerBuilder()
    .enableFeature(google.picker.Feature.NAV_HIDDEN)
    .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
    .setDeveloperKey(apiKey)
    .setAppId(appId)
    .setOAuthToken(token)
    .addView(
      new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setIncludeFolders(true)
        // Note: setEnableDrives doesn't seem to work
        // .setEnableDrives(true)
        .setSelectFolderEnabled(true)
        .setMode(google.picker.DocsViewMode.LIST),
    )
    // NOTE: photos is broken and results in an error being returned from Google
    // I think it's the old Picasa photos
    // .addView(google.picker.ViewId.PHOTOS)
    .setCallback((res) => {
      if (signal?.aborted) return
      clearTimeout(loadTimeout)
      if (res.action === google.picker.Action.ERROR) {
        failPicker()
        return
      }
      onPicked(res)
    })
    .build()

  const failPicker = () => {
    picker.dispose()
    onPickerFailed()
  }
  const loadTimeout = setTimeout(failPicker, DRIVE_PICKER_LOAD_TIMEOUT_MS)

  picker.setVisible(true)
  signal?.addEventListener('abort', () => {
    clearTimeout(loadTimeout)
    picker.dispose()
  })
}

async function createPhotosSession(
  token: string,
  signal: AbortSignal,
): Promise<PickingSession> {
  const response = await fetch(
    'https://photospicker.googleapis.com/v1/sessions',
    { method: 'post', headers: getAuthHeader(token), signal },
  )
  if (response.status === 401) {
    const resp = await response.json()
    if (resp.error?.status === 'UNAUTHENTICATED') {
      throw new InvalidTokenError()
    }
  }
  if (!response.ok) throw new Error('Failed to create a session')
  return response.json()
}

async function resolvePickedPhotos({
  accessToken,
  pickingSession,
  signal,
}: {
  accessToken: string
  pickingSession: PickingSession
  signal: AbortSignal
}) {
  const headers = getAuthHeader(accessToken)

  let pageToken: string | undefined
  let mediaItems: MediaItem[] = []
  do {
    const pageSize = 100
    const response = await fetch(
      `https://photospicker.googleapis.com/v1/mediaItems?${new URLSearchParams({ sessionId: pickingSession.id, pageSize: String(pageSize), ...(pageToken && { pageToken }) }).toString()}`,
      { headers, signal },
    )
    if (!response.ok) throw new Error('Failed to get a media items')
    const {
      mediaItems: batchMediaItems,
      nextPageToken,
    }: { mediaItems: MediaItem[]; nextPageToken?: string } =
      await response.json()
    pageToken = nextPageToken
    mediaItems.push(...batchMediaItems)
  } while (pageToken)

  // Filter out items that aren't fully processed or ready
  mediaItems = mediaItems.flatMap((i) =>
    i.type === 'PHOTO' ||
    (i.type === 'VIDEO' &&
      i.mediaFile.mediaFileMetadata.videoMetadata.processingStatus === 'READY')
      ? [i]
      : [],
  )

  // Transform media items into picked items with appropriate metadata
  return mediaItems.map((mediaItem) => {
    const {
      id,
      type,
      mediaFile: { mimeType, filename, baseUrl },
    } = mediaItem

    return {
      platform: 'photos' as const,
      id,
      mimeType,
      // we want the original resolution, so we don't append any parameter to the baseUrl
      // https://developers.google.com/photos/library/guides/access-media-items#base-urls
      url: type === 'VIDEO' ? `${baseUrl}=dv` : `${baseUrl}=d`, // dv to download video, d to get original image (non cropped)
      name: filename,
      metadata: {
        // Note that metadata keys `filename` and `type` have special meanings in Companion
        // and should not be overridden
        googlePhotosFileType: mediaItem.type,
        createTime: mediaItem.createTime,

        width: mediaItem.mediaFile.mediaFileMetadata.width,
        height: mediaItem.mediaFile.mediaFileMetadata.height,

        ...(mediaItem.type === 'PHOTO' && {
          cameraMake:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata?.cameraMake,
          cameraModel:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata?.cameraModel,
          focalLength:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata?.focalLength,
          apertureFNumber:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata
              ?.apertureFNumber,
          isoEquivalent:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata?.isoEquivalent,
          exposureTime:
            mediaItem.mediaFile.mediaFileMetadata.photoMetadata?.exposureTime,
        }),

        ...(mediaItem.type === 'VIDEO' && {
          cameraMake:
            mediaItem.mediaFile.mediaFileMetadata.videoMetadata.cameraMake,
          cameraModel:
            mediaItem.mediaFile.mediaFileMetadata.videoMetadata.cameraModel,
          fps: mediaItem.mediaFile.mediaFileMetadata.videoMetadata.fps,
          processingStatus:
            mediaItem.mediaFile.mediaFileMetadata.videoMetadata
              .processingStatus,
        }),
      },
    }
  })
}

type ActivePickingSession = { token: string; session: PickingSession }

async function pollPickingSession({
  getPickingSession,
  onPickingSessionClear,
  signal,
  onFilesPicked,
  onError,
}: {
  getPickingSession: () => ActivePickingSession | undefined
  onPickingSessionClear: () => void
  signal: AbortSignal
  onFilesPicked: (files: PickedItem[], accessToken: string) => void
  onError: (err: unknown) => void
}): Promise<void> {
  // if we have an active session, poll it until it either times out, or the user selects some photos.
  // Note that the user can also just close the page, but we get no indication of that from Google when polling,
  // so we just have to continue polling in the background, so we can react to it
  // in case the user opens the photo selector again. Hence the infinite for loop
  for (;;) {
    try {
      signal.throwIfAborted()
      const interval = parseFloat(
        getPickingSession()?.session.pollingConfig.pollInterval ?? '1',
      )

      await new Promise<void>((resolve, reject) => {
        setTimeout(() => {
          signal.removeEventListener('abort', reject)
          resolve()
        }, interval * 1000)
        signal.addEventListener('abort', reject, { once: true })
      })

      const active = getPickingSession()
      if (active) {
        const { session: pickingSession, token: accessToken } = active
        const headers = getAuthHeader(accessToken)

        // https://developers.google.com/photos/picker/reference/rest/v1/sessions
        const response = await fetch(
          `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(pickingSession.id)}`,
          { headers, signal },
        )
        if (!response.ok) throw new Error('Failed to get session')
        const json: PickingSession = await response.json()
        signal.throwIfAborted()
        if (active !== getPickingSession()) continue
        if (json.mediaItemsSet) {
          // console.log('User picked!', json)
          const resolvedPhotos = await resolvePickedPhotos({
            accessToken,
            pickingSession,
            signal,
          })
          signal.throwIfAborted()
          if (active !== getPickingSession()) continue
          onPickingSessionClear()
          onFilesPicked(resolvedPhotos, accessToken)
        }
        if (pickingSession.pollingConfig.timeoutIn === '0s') {
          onPickingSessionClear()
        }
      }
    } catch (err) {
      if (
        signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return
      }
      // just report the error and continue polling
      onError(err)
    }
  }
}

export const mapPickerFile = (
  {
    requestClientId,
    accessToken,
    companionUrl,
  }: {
    requestClientId: string
    accessToken: string
    companionUrl: string
  },
  { id, mimeType, name, platform, ...rest }: PickedItem,
) => ({
  name,
  type: mimeType,
  data: {
    size: null, // defer to companion to determine size
  },
  isRemote: true,
  remote: {
    companionUrl,
    url: `${companionUrl}/google-picker/get`,
    body: {
      fileId: id,
      accessToken,
      platform,
      ...('url' in rest && { url: rest.url }),
    },
    requestClientId,
  },
  ...(('metadata' in rest && {
    meta: rest.metadata,
  }) as Meta), // dunno how to type this
})

export function createGooglePickerStoreAdapter({
  uppy,
  getPluginState,
  setPluginState,
}: {
  uppy: Uppy<any, any>
  getPluginState: () => GooglePickerState
  setPluginState: (state: Partial<GooglePickerState>) => void
}) {
  return {
    getSnapshot: () => getPluginState(),
    setState: (
      updater:
        | GooglePickerState
        | ((prevState: GooglePickerState) => GooglePickerState),
    ) => {
      const newState =
        typeof updater === 'function' ? updater(getPluginState()) : updater

      setPluginState(newState)
    },
    subscribe: (listener: (state: GooglePickerState) => void) => {
      const onStateUpdate: UppyEventMap<any, any>['state-update'] = (
        _prev,
        _next,
        patch,
      ): void => {
        const screenCapturePatch = (patch?.plugins?.GoogleDrivePicker ??
          patch?.plugins?.GooglePhotosPicker) as GooglePickerState | undefined

        if (screenCapturePatch) listener(screenCapturePatch)
      }

      uppy.on('state-update', onStateUpdate)
      return () => uppy.off('state-update', onStateUpdate)
    },
  }
}

export type GooglePickerState = {
  loading: boolean
  accessToken: string | null | undefined
}

export type GooglePickerStore = ReturnType<
  typeof createGooglePickerStoreAdapter
>

export interface GooglePickerOptions
  extends Pick<RequestClientOptions, 'companionUrl'>,
    Pick<CompanionPluginOptions, 'storage'> {
  pickerType: GooglePickerType
  clientId: string
  requestClientId: string
  apiKey?: string
  appId?: string
  store: GooglePickerStore
}

// Hooks for the same plugin share credentials and loading state, even though
// each hook owns its own picker, callbacks and lifetime.
type SharedPickerState = {
  epoch: number
  activeControllers: Set<() => void>
  loadingCount: number
}

const pickerStates = new WeakMap<Uppy, Map<string, SharedPickerState>>()

function getPickerState(uppy: Uppy, key: string): SharedPickerState {
  let states = pickerStates.get(uppy)
  if (!states) {
    states = new Map()
    pickerStates.set(uppy, states)
  }
  let shared = states.get(key)
  if (!shared) {
    shared = { epoch: 0, activeControllers: new Set(), loadingCount: 0 }
    states.set(key, shared)
  }
  return shared
}

export function createGooglePickerController({
  uppy,
  store,
  storage: persistentStore = defaultStorage,
  pickerType,
  companionUrl,
  requestClientId = pickerType === 'drive'
    ? 'GoogleDrivePicker'
    : 'GooglePhotosPicker',
  clientId,
  apiKey,
  appId,
}: {
  uppy: Uppy
} & GooglePickerOptions) {
  const storageKey = `uppy:google-${pickerType}-picker:accessToken`
  // Scope coordination to this plugin instance so separate plugins on the same
  // Uppy instance do not close or lock each other.
  const sharedKey = `${storageKey}:${requestClientId}`

  let abortController = new AbortController()
  let initPromise: Promise<void> | undefined
  let pendingRead: Promise<string | null> | undefined
  let pickingSession: ActivePickingSession | undefined
  let unopenedSession: ActivePickingSession | undefined
  let pendingShow: Promise<void> | undefined
  const loadingOwners = new Set<() => void>()

  const handleFilesPicked = (files: PickedItem[], accessToken: string) => {
    uppy.addFiles(
      files.map((file) =>
        mapPickerFile({ requestClientId, accessToken, companionUrl }, file),
      ),
    )
  }

  function queueTokenWrite(write: () => Promise<void>) {
    const writes =
      tokenWrites.get(persistentStore) ?? new Map<string, Promise<void>>()
    tokenWrites.set(persistentStore, writes)
    const tail = (writes.get(storageKey) ?? Promise.resolve())
      .then(write)
      .catch((err) => uppy.log(err))
      .finally(() => {
        if (writes.get(storageKey) !== tail) return
        writes.delete(storageKey)
        if (writes.size === 0) tokenWrites.delete(persistentStore)
      })
    writes.set(storageKey, tail)
    return tail
  }

  async function readToken() {
    const write = tokenWrites.get(persistentStore)?.get(storageKey)
    if (write) await write
    return persistentStore.getItem(storageKey)
  }

  function setAccessToken(accessToken: string | null) {
    const write = queueTokenWrite(async () => {
      if (accessToken != null) {
        try {
          await persistentStore.setItem(storageKey, accessToken)
          return
        } catch (err) {
          // Don't restore the previous account on remount if saving failed.
          uppy.log(err)
        }
      }
      await persistentStore.removeItem(storageKey)
    })
    store.setState((s) => ({ ...s, accessToken }))
    return write
  }

  // Opening the picker and listing a picked Drive folder can overlap.
  // Each operation releases only its own share, including on early unmount.
  function beginLoading() {
    const shared = getPickerState(uppy, sharedKey)
    function endLoading() {
      if (!loadingOwners.delete(endLoading)) return
      shared.loadingCount -= 1
      if (shared.loadingCount === 0) {
        store.setState((s) => ({ ...s, loading: false }))
      }
    }
    loadingOwners.add(endLoading)
    shared.loadingCount += 1
    if (shared.loadingCount === 1) {
      store.setState((s) => ({ ...s, loading: true }))
    }
    return endLoading
  }

  function invalidateSiblings(shared: SharedPickerState) {
    shared.epoch += 1
    for (const abortFlow of shared.activeControllers) {
      if (abortFlow !== stop) abortFlow()
    }
  }

  // Other hooks can switch the plugin's account while this picker is open.
  function getPickingSession() {
    if (pickingSession?.token !== store.getSnapshot().accessToken) {
      pickingSession = undefined
    }
    return pickingSession
  }

  function startPolling(signal: AbortSignal) {
    if (pickerType !== 'photos') return
    pollPickingSession({
      getPickingSession,
      onPickingSessionClear: () => {
        pickingSession = undefined
      },
      signal,
      onFilesPicked: handleFilesPicked,
      onError: (err) => uppy.log(err),
    })
  }

  function openPhotosPicker(active: ActivePickingSession) {
    const picker = window.open(active.session.pickerUri)
    if (!picker) {
      if (pickingSession !== active) {
        pickingSession = undefined
        unopenedSession = active
      }
      uppy.log(
        'Google Photos Picker popup was blocked by the browser',
        'warning',
      )
      return
    }
    unopenedSession = undefined
    pickingSession = active
    abortController.signal.addEventListener('abort', () => picker.close(), {
      once: true,
    })
  }

  async function init() {
    if (initPromise == null) {
      getPickerState(uppy, sharedKey).activeControllers.add(stop)
      // Each init gets its own controller, so reset() stops this flow even
      // after a newer init has replaced `abortController`.
      abortController = new AbortController()
      const { signal } = abortController
      if (store.getSnapshot().accessToken !== undefined) {
        initPromise = Promise.resolve()
        startPolling(signal)
        return
      }
      pendingRead = readToken()
      const promise = pendingRead.then((storedToken) => {
        if (signal.aborted) return
        pendingRead = undefined
        // Another controller may have switched accounts during the read.
        if (store.getSnapshot().accessToken === undefined) {
          store.setState((s) => ({ ...s, accessToken: storedToken }))
        }
        startPolling(signal)
      })
      initPromise = promise
      // A failed read must not stick: the next init() reads again.
      promise.catch(() => {
        if (initPromise === promise) {
          initPromise = undefined
          pendingRead = undefined
        }
      })
    }
    await initPromise
  }

  // Opening the picker and switching accounts share one popup. Return the
  // same promise until the picker is shown, then allow it to be reopened.
  function showPicker(prompt: '' | 'select_account'): Promise<void> {
    if (pendingShow) return pendingShow
    const show = runShowPicker(prompt).finally(() => {
      if (pendingShow === show) pendingShow = undefined
    })
    pendingShow = show
    return show
  }

  async function runShowPicker(prompt: '' | 'select_account') {
    // Retry a blocked Photos window directly in the click handler, before
    // awaiting anything that could consume the browser's user activation.
    if (prompt === '' && unopenedSession) {
      if (unopenedSession.token === store.getSnapshot().accessToken) {
        openPhotosPicker(unopenedSession)
        return
      }
      unopenedSession = undefined
    }

    const switching = prompt === 'select_account'
    const ready = init()
    const shared = getPickerState(uppy, sharedKey)
    let flowEpoch = shared.epoch
    // init() has set this flow's controller synchronously by now.
    let { signal } = abortController
    await ready
    if (signal.aborted || shared.epoch !== flowEpoch) return

    let { accessToken } = store.getSnapshot()
    const isCurrent = () =>
      !signal.aborted &&
      shared.epoch === flowEpoch &&
      (switching || store.getSnapshot().accessToken === accessToken)

    const doShowPicker = async (token: string) => {
      if (!isCurrent()) return
      if (pickerType === 'drive') {
        if (apiKey == null || appId == null)
          throw new TypeError(
            'apiKey and appId are required for Google Drive picker',
          )
        await showDrivePicker({
          token,
          apiKey,
          appId,
          onFilesPicked: handleFilesPicked,
          signal,
          beginLoading,
          onError: (err: unknown) => {
            uppy.log(err)
            uppy.info(uppy.i18n('failedToAddFiles'), 'error')
          },
          onPickerFailed: () => {
            uppy.log(
              'Google Drive Picker failed to load. Possible causes: third-party cookies blocked, API key restrictions not matching this origin, Google Picker API not enabled, or apiKey/clientId/appId from different Google Cloud projects.',
              'error',
            )
            uppy.info(uppy.i18n('googleDrivePickerFailed'), 'error', 15_000)
          },
        })
      } else {
        const active = getPickingSession() ?? {
          token,
          session: await createPhotosSession(token, signal),
        }
        if (isCurrent()) openPhotosPicker(active)
      }
    }

    const authorizeAndShow = async () => {
      const token = await authorize({ clientId, pickerType, prompt })
      if (!isCurrent()) return
      if (switching) {
        // Stop the previous account's callbacks only after authorization succeeds.
        invalidateSiblings(shared)
        flowEpoch = shared.epoch
        abortController.abort()
        abortController = new AbortController()
        signal = abortController.signal
        pickingSession = undefined
        unopenedSession = undefined
        startPolling(signal)
      }
      accessToken = token
      await Promise.all([setAccessToken(token), doShowPicker(token)])
    }

    const endShowLoading = beginLoading()
    try {
      await ensureScriptsInjected(pickerType)
      if (!isCurrent()) return

      try {
        if (switching || accessToken == null) await authorizeAndShow()
        else await doShowPicker(accessToken)
      } catch (err) {
        if (!isCurrent()) return
        if (switching || !(err instanceof InvalidTokenError)) throw err
        uppy.log('Token is invalid or expired, reauthenticating')
        accessToken = null
        setAccessToken(null)
        await authorizeAndShow()
      }
    } catch (err) {
      if (!isCurrent()) return
      if (
        typeof err === 'object' &&
        err &&
        'type' in err &&
        err.type === 'popup_closed'
      ) {
        return
      }
      if (err instanceof InvalidTokenError) {
        accessToken = null
        await setAccessToken(null)
      }
      uppy.log(err)
    } finally {
      endShowLoading()
    }
  }

  function stop() {
    abortController.abort()
    pickingSession = undefined
    unopenedSession = undefined
    initPromise = undefined
    pendingRead = undefined
    pendingShow = undefined
    for (const endLoading of loadingOwners) endLoading()
  }

  async function logout() {
    let { accessToken } = store.getSnapshot()
    const read = pendingRead
    const shared = pickerStates.get(uppy)?.get(sharedKey)
    if (shared) invalidateSiblings(shared)
    stop()
    const endLogoutLoading = beginLoading()
    // Sign out locally right away. Keep loading active until storage removal
    // and Google revocation finish so reauthentication cannot race revocation.
    try {
      const removal = queueTokenWrite(async () => {
        if (accessToken === undefined) {
          try {
            accessToken = await (read ?? persistentStore.getItem(storageKey))
          } catch (err) {
            uppy.log(err)
          }
        }
        await persistentStore.removeItem(storageKey)
      })
      store.setState((s) => ({ ...s, accessToken: null }))
      await removal
      if (accessToken) {
        try {
          await doLogout(accessToken)
        } catch (err) {
          uppy.log(err)
        }
      }
    } finally {
      endLogoutLoading()
    }
  }

  function reset() {
    const states = pickerStates.get(uppy)
    const shared = states?.get(sharedKey)
    if (!states || !shared?.activeControllers.delete(stop)) return
    stop()
    if (shared.activeControllers.size > 0) return
    states.delete(sharedKey)
    if (states.size === 0) pickerStates.delete(uppy)
    store.setState((s) => ({ ...s, accessToken: undefined, loading: false }))
  }

  return {
    init,
    show: () => showPicker(''),
    switchAccount: () => showPicker('select_account'),
    reset,
    logout,
  }
}
