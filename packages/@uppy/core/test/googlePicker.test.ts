import type { GooglePickerState } from '../lib/companion-client/googlePicker.js'
import type { AsyncStore } from '../lib/index.js'

import { h, render } from 'preact'
import { expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'

import * as googlePicker from '../lib/companion-client/googlePicker.js'
import Core from '../lib/index.js'
import GooglePickerView from '../lib/provider-views/GooglePicker/GooglePickerView.js'

function setup(
  uppy: Core,
  getItem: AsyncStore['getItem'],
  pickerType: 'drive' | 'photos' = 'drive',
  picker = googlePicker,
) {
  let state: GooglePickerState = { accessToken: undefined, loading: false }
  const storage = { getItem, setItem: vi.fn(), removeItem: vi.fn() }
  const store = picker.createGooglePickerStoreAdapter({
    uppy,
    getPluginState: () => state,
    setPluginState: (patch) => {
      state = { ...state, ...patch }
    },
  })

  function createController() {
    const controller = picker.createGooglePickerController({
      uppy,
      pickerType,
      clientId: 'client-id',
      apiKey: 'api-key',
      appId: 'app-id',
      requestClientId: 'GooglePicker',
      companionUrl: 'https://companion.example.com',
      store,
      storage,
    })
    onTestFinished(() => controller.reset())
    return controller
  }
  return {
    controller: createController(),
    createController,
    storage,
    getState: () => state,
  }
}

it('shares an in-flight show() across overlapping calls and resets', async () => {
  using uppy = new Core()
  const firstRead = Promise.withResolvers<string | null>()
  const secondRead = Promise.withResolvers<string | null>()
  const thirdRead = Promise.withResolvers<string | null>()
  const reads = [firstRead.promise, secondRead.promise, thirdRead.promise]
  const { controller } = setup(uppy, () => reads.shift()!)

  const firstShow = controller.show()
  expect(controller.show()).toBe(firstShow)

  controller.reset()
  const secondShow = controller.show()

  // The pre-reset show settling must not release the newer show's guard.
  firstRead.reject(new Error('Old token read failed'))
  await expect(firstShow).rejects.toThrow('Old token read failed')
  expect(controller.show()).toBe(secondShow)
  // Nor clear the newer read: init() joins it instead of reading again.
  const sameInit = controller.init()
  expect(reads).toHaveLength(1)

  const currentError = new Error('Current token read failed')
  secondRead.reject(currentError)
  await expect(secondShow).rejects.toBe(currentError)
  await expect(sameInit).rejects.toBe(currentError)
  // Released, and the failed read isn't cached: this call reads again.
  const thirdShow = controller.show()
  expect(thirdShow).not.toBe(secondShow)
  const retryError = new Error('Retried token read failed')
  thirdRead.reject(retryError)
  await expect(thirdShow).rejects.toBe(retryError)
})

it('ignores a token read that settles after reset()', async () => {
  using uppy = new Core()
  const firstRead = Promise.withResolvers<string | null>()
  const reads = [firstRead.promise, new Promise<string | null>(() => {})]
  const { controller, getState } = setup(uppy, () => reads.shift()!)

  const firstShow = controller.show()
  controller.reset()
  controller.show()

  firstRead.resolve('old-token')
  // Resolves rather than rejects: the hooks call init() unhandled.
  await expect(firstShow).resolves.toBeUndefined()
  expect(getState()).toEqual({ accessToken: undefined, loading: false })
})

it('a show reset while scripts load leaves the next flow alone', async () => {
  using uppy = new Core()
  const coldPicker = await vi.importActual<typeof googlePicker>(
    '../lib/companion-client/googlePicker.js?cold',
  )
  const scripts: HTMLScriptElement[] = []
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    scripts.push(node as HTMLScriptElement)
    return node
  })
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('no network'))
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
  const { controller, getState } = setup(
    uppy,
    async () => 'token',
    'photos',
    coldPicker,
  )

  const first = controller.show()
  await vi.waitFor(() => expect(scripts).toHaveLength(2))
  controller.reset()
  controller.show() // the next flow, left waiting on its own scripts
  await vi.waitFor(() => expect(scripts).toHaveLength(4))
  for (const script of scripts.slice(0, 2)) {
    script.dispatchEvent(new Event('load'))
  }
  await first

  expect(fetchSpy).not.toHaveBeenCalled()
  expect(getState()).toEqual({ accessToken: 'token', loading: true })
})

function mockGoogle() {
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    node.dispatchEvent(new Event('load'))
    return node
  })
  onTestFinished(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  vi.stubGlobal('gapi', {
    load: (_name: string, ready: () => void) => ready(),
    client: { load: async () => {} },
  })
  const requestAccessToken = vi.fn()
  const initTokenClient = vi.fn(
    (_options: {
      callback: (response: { access_token: string } | { error: string }) => void
      error_callback: (error: { type: string }) => void
    }) => ({ requestAccessToken }),
  )
  const revoke = vi.fn((_token: string, done: () => void) => done())
  const drivePickers: DrivePicker[] = []
  const chain = vi.fn().mockReturnThis()
  class DrivePicker {
    token = ''
    callback!: (event: {
      action: string
      docs: { id: string; name: string; mimeType?: string }[]
    }) => void
    enableFeature = chain
    setDeveloperKey = chain
    setAppId = chain
    addView = chain
    build = chain
    dispose = vi.fn()
    setOAuthToken(token: string) {
      this.token = token
      return this
    }
    setCallback(callback: DrivePicker['callback']) {
      this.callback = callback
      return this
    }
    setVisible() {
      drivePickers.push(this)
    }
    pickFolder() {
      this.callback({
        action: 'picked',
        docs: [
          {
            id: 'folder',
            name: 'Folder',
            mimeType: 'application/vnd.google-apps.folder',
          },
        ],
      })
    }
  }
  vi.stubGlobal('google', {
    accounts: { oauth2: { initTokenClient, revoke } },
    picker: {
      Action: { PICKED: 'picked', ERROR: 'error' },
      Feature: {},
      ViewId: {},
      DocsViewMode: {},
      PickerBuilder: DrivePicker,
      DocsView: class {
        setIncludeFolders = chain
        setSelectFolderEnabled = chain
        setMode = chain
      },
    },
  })

  const open = vi.fn<() => Pick<Window, 'close'> | null>(() => ({
    close: vi.fn(),
  }))
  vi.stubGlobal('open', open)
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((_url, init) => {
      const id = new Headers(init?.headers).get('authorization')?.split(' ')[1]
      return Promise.resolve(
        Response.json({
          id,
          pickerUri: `https://picker.example.com/${id}`,
          pollingConfig: { pollInterval: '60s', timeoutIn: '120s' },
        }),
      )
    })

  async function chooser(index = 0) {
    await vi.waitFor(() =>
      expect(requestAccessToken).toHaveBeenCalledTimes(index + 1),
    )
    return initTokenClient.mock.calls[index][0]
  }
  async function switchAccount(
    controller: ReturnType<typeof googlePicker.createGooglePickerController>,
  ) {
    const switching = controller.switchAccount()
    const account = await chooser()
    account.callback({ access_token: 'new' })
    await switching
  }
  return {
    drivePickers,
    initTokenClient,
    requestAccessToken,
    revoke,
    chooser,
    switchAccount,
    open,
    fetch,
  }
}

it.each([
  ['drive', 'drive.file'],
  ['photos', 'photospicker.mediaitems.readonly'],
] as const)('requests only the %s picker scope', async (pickerType, scope) => {
  using uppy = new Core()
  const { initTokenClient, requestAccessToken, chooser } = mockGoogle()
  const { controller } = setup(uppy, async () => null, pickerType)
  const showing = controller.show()
  const account = await chooser()
  account.callback({ error: 'access_denied' })
  await showing

  expect(requestAccessToken).toHaveBeenCalledWith({ prompt: '' })
  expect(initTokenClient).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: `https://www.googleapis.com/auth/${scope}`,
      include_granted_scopes: false,
    }),
  )
})

it('switches accounts without revoking access and starts a fresh Photos session', async () => {
  using uppy = new Core()
  const { chooser, initTokenClient, requestAccessToken, revoke, open, fetch } =
    mockGoogle()
  const { controller, getState, storage } = setup(uppy, () => 'old', 'photos')
  const showing = controller.show()
  expect(controller.switchAccount()).toBe(showing)
  await showing
  expect(open).toHaveBeenCalledWith('https://picker.example.com/old')

  const switching = controller.switchAccount()
  expect(controller.switchAccount()).toBe(switching)
  expect(controller.show()).toBe(switching)
  const account = await chooser()
  expect(initTokenClient).toHaveBeenCalledWith(
    expect.objectContaining({
      include_granted_scopes: false,
      scope: 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
    }),
  )
  expect(requestAccessToken).toHaveBeenCalledWith({ prompt: 'select_account' })
  expect(getState()).toEqual({ accessToken: 'old', loading: true })
  account.callback({ access_token: 'new' })
  await switching

  expect(revoke).not.toHaveBeenCalled()
  expect(getState()).toEqual({ accessToken: 'new', loading: false })
  expect(storage.setItem).toHaveBeenLastCalledWith(
    'uppy:google-photos-picker:accessToken',
    'new',
  )
  expect(open).toHaveBeenLastCalledWith('https://picker.example.com/new')
  await controller.show()
  expect(open).toHaveBeenLastCalledWith('https://picker.example.com/new')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each(['popup_closed', 'popup_failed_to_open', 'access_denied'])(
  'keeps the previous token and Photos session on %s',
  async (error) => {
    using uppy = new Core()
    const { chooser, open, fetch } = mockGoogle()
    const { controller, getState, storage } = setup(uppy, () => 'old', 'photos')
    await controller.show()
    const switching = controller.switchAccount()
    const account = await chooser()
    if (error === 'access_denied') account.callback({ error })
    else account.error_callback({ type: error })
    await switching

    expect(getState()).toEqual({ accessToken: 'old', loading: false })
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledTimes(1)
    await controller.show()
    expect(open).toHaveBeenLastCalledWith('https://picker.example.com/old')
    expect(fetch).toHaveBeenCalledTimes(1)
  },
)

it.each(['same', 'second'])(
  'ignores a late Photos poll after an account switch in the %s controller',
  async (which) => {
    using uppy = new Core()
    const { switchAccount, fetch, open } = mockGoogle()
    vi.useFakeTimers()
    const { controller, createController } = setup(uppy, () => 'old', 'photos')
    await controller.show()
    const oldPoll = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(oldPoll.promise)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenLastCalledWith(
      'https://photospicker.googleapis.com/v1/sessions/old',
      expect.anything(),
    )

    await switchAccount(which === 'same' ? controller : createController())
    await controller.show()
    fetch.mockClear()
    const response = new Response()
    vi.spyOn(response, 'json').mockResolvedValue({ mediaItemsSet: true })
    oldPoll.resolve(response)
    await vi.advanceTimersByTimeAsync(0)
    await controller.show()
    expect(open).toHaveBeenLastCalledWith('https://picker.example.com/new')
    expect(fetch).not.toHaveBeenCalled()
  },
)

it('does not poll or reopen another account’s Photos session in a second controller', async () => {
  using uppy = new Core()
  const { switchAccount, fetch, open } = mockGoogle()
  vi.useFakeTimers()
  const { controller, createController } = setup(uppy, () => 'old', 'photos')
  const other = createController()
  await other.show()
  await switchAccount(controller)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(
    'https://photospicker.googleapis.com/v1/sessions/old',
  )

  await other.show()
  expect(open).toHaveBeenLastCalledWith('https://picker.example.com/new')
  expect(fetch).toHaveBeenLastCalledWith(
    'https://photospicker.googleapis.com/v1/sessions',
    expect.objectContaining({
      method: 'post',
      headers: { authorization: 'Bearer new' },
    }),
  )
})

it.each([200, 401])(
  'ignores a late Photos session response (%i) after another controller switches',
  async (status) => {
    using uppy = new Core()
    const { switchAccount, fetch, open, requestAccessToken } = mockGoogle()
    const { controller, createController, getState } = setup(
      uppy,
      () => 'old',
      'photos',
    )
    const response = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(response.promise)
    const showing = createController().show()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await switchAccount(controller)
    requestAccessToken.mockImplementation(() => {
      throw new Error('Unexpected authorization')
    })
    response.resolve(
      Response.json(
        status === 401
          ? { error: { status: 'UNAUTHENTICATED' } }
          : { pickerUri: 'https://picker.example.com/old' },
        { status },
      ),
    )
    await showing
    expect(getState().accessToken).toBe('new')
    expect(requestAccessToken).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('https://picker.example.com/new')
  },
)

it('ignores a slow initial read if another controller has since switched accounts', async () => {
  using uppy = new Core()
  const { switchAccount } = mockGoogle()
  const read = Promise.withResolvers<string | null>()
  const getItem = vi
    .fn<AsyncStore['getItem']>()
    .mockReturnValueOnce(read.promise)
    .mockReturnValue('old')
  const { controller, createController, getState } = setup(
    uppy,
    getItem,
    'photos',
  )
  const initializing = createController().init()
  await switchAccount(controller)
  read.resolve('old')
  await initializing
  expect(getState().accessToken).toBe('new')
})

it.each(['show', 'switchAccount'] as const)(
  'keeps the Drive token when validation returns 503 during %s',
  async (method) => {
    using uppy = new Core()
    const { switchAccount, fetch, requestAccessToken } = mockGoogle()
    const { controller, getState, storage } = setup(uppy, () => 'old')
    fetch.mockResolvedValue(new Response(null, { status: 503 }))
    if (method === 'show') {
      requestAccessToken.mockImplementation(() => {
        throw new Error('Unexpected authorization')
      })
      await controller.show()
    } else {
      await switchAccount(controller)
    }
    expect(getState()).toEqual({
      accessToken: method === 'show' ? 'old' : 'new',
      loading: false,
    })
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(requestAccessToken).not.toHaveBeenCalledWith({ prompt: '' })
  },
)

it('only prompts for an account on an explicit switch, even with an expired Drive token', async () => {
  using uppy = new Core()
  const { chooser, fetch, requestAccessToken } = mockGoogle()
  const { controller, getState } = setup(uppy, () => 'expired')
  fetch.mockResolvedValue(new Response(null, { status: 401 }))
  const switching = controller.switchAccount()
  const account = await chooser()
  expect(fetch).not.toHaveBeenCalled()
  expect(requestAccessToken).toHaveBeenCalledWith({ prompt: 'select_account' })
  account.error_callback({ type: 'popup_closed' })
  await switching

  const showing = controller.show()
  const reauth = await chooser(1)
  expect(requestAccessToken).toHaveBeenLastCalledWith({ prompt: '' })
  reauth.callback({ error: 'access_denied' })
  await showing
  expect(getState()).toEqual({ accessToken: null, loading: false })
})

it.each([401, 503])(
  'handles a Photos session failure (%i) after switching',
  async (status) => {
    using uppy = new Core()
    const { switchAccount, fetch, open, requestAccessToken } = mockGoogle()
    const { controller, getState } = setup(uppy, () => 'old', 'photos')
    await controller.show()
    fetch.mockResolvedValueOnce(
      Response.json({ error: { status: 'UNAUTHENTICATED' } }, { status }),
    )
    await switchAccount(controller)

    expect(getState()).toEqual({
      accessToken: status === 401 ? null : 'new',
      loading: false,
    })
    expect(open).toHaveBeenCalledTimes(1)
    expect(requestAccessToken).toHaveBeenCalledTimes(1)
  },
)

it('ignores a late account choice after reset without releasing the new guard', async () => {
  using uppy = new Core()
  const { chooser, open } = mockGoogle()
  const { controller, getState } = setup(uppy, () => 'old', 'photos')
  const first = controller.switchAccount()
  const previous = await chooser()
  controller.reset()
  const second = controller.switchAccount()
  const current = await chooser(1)
  previous.callback({ access_token: 'stale' })
  await first
  expect(open).not.toHaveBeenCalled()
  expect(getState()).toEqual({ accessToken: 'old', loading: true })
  expect(controller.show()).toBe(second)
  current.callback({ access_token: 'new' })
  await second
  expect(open).toHaveBeenCalledWith('https://picker.example.com/new')
})

it('can log out a stored account before the Google scripts have loaded', async () => {
  using uppy = new Core()
  const coldPicker = await vi.importActual<typeof googlePicker>(
    '../lib/companion-client/googlePicker.js?logout',
  )
  const revoke = vi.fn((_token: string, done: () => void) => done())
  vi.stubGlobal('google', undefined)
  using _scripts = vi
    .spyOn(document.head, 'appendChild')
    .mockImplementation((node) => {
      vi.stubGlobal('google', { accounts: { oauth2: { revoke } } })
      node.dispatchEvent(new Event('load'))
      return node
    })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { controller, getState } = setup(
    uppy,
    () => 'old',
    'photos',
    coldPicker,
  )
  await controller.init()
  await controller.logout()
  expect(revoke).toHaveBeenCalledWith('old', expect.any(Function))
  expect(getState()).toEqual({ accessToken: null, loading: false })
})

it.each(['same', 'replacement'])(
  'orders logout in the %s controller after a delayed token write',
  async (which) => {
    using uppy = new Core()
    const { switchAccount, revoke } = mockGoogle()
    let saved: string | null = 'old'
    const { controller, createController, storage } = setup(
      uppy,
      () => saved,
      'photos',
    )
    const write = Promise.withResolvers<void>()
    storage.setItem.mockImplementation(async (_key, value) => {
      await write.promise
      saved = value
    })
    storage.removeItem.mockImplementation(() => {
      saved = null
    })

    const switching = switchAccount(controller)
    await vi.waitFor(() => expect(storage.setItem).toHaveBeenCalled())
    if (which === 'replacement') controller.reset()
    const current = which === 'same' ? controller : createController()
    const initializing = current.init()
    const logout = current.logout()
    write.resolve()
    await Promise.all([switching, initializing, logout])
    expect(saved).toBeNull()
    expect(revoke).toHaveBeenCalledWith('new', expect.any(Function))
  },
)

it('removes the previous account from storage if saving a new token fails', async () => {
  using uppy = new Core()
  const { switchAccount } = mockGoogle()
  const log = vi.spyOn(uppy, 'log')
  let saved: string | null = 'old'
  const { controller, createController, getState, storage } = setup(
    uppy,
    () => saved,
    'photos',
  )
  const error = new Error('Storage write failed')
  storage.setItem.mockRejectedValueOnce(error)
  storage.removeItem.mockImplementation(() => {
    saved = null
  })
  await switchAccount(controller)
  expect(log).toHaveBeenCalledWith(error)
  expect(getState().accessToken).toBe('new')
  controller.reset()
  await createController().init()
  expect(getState().accessToken).toBeNull()
})

it('revokes a stored token when logout interrupts the initial read', async () => {
  using uppy = new Core()
  const { revoke } = mockGoogle()
  const read = Promise.withResolvers<string | null>()
  const getItem = vi.fn(() => read.promise)
  const { controller, storage, getState } = setup(uppy, getItem)
  const initializing = controller.init()
  const logout = controller.logout()
  read.resolve('stored')
  await Promise.all([initializing, logout])
  expect(revoke).toHaveBeenCalledWith('stored', expect.any(Function))
  expect(getItem).toHaveBeenCalledTimes(1)
  expect(storage.removeItem).toHaveBeenCalledTimes(1)
  expect(getState()).toEqual({ accessToken: null, loading: false })
})

it('completes local logout even if the Google script fails to load', async () => {
  using uppy = new Core()
  const picker = await vi.importActual<typeof googlePicker>(
    '../lib/companion-client/googlePicker.js?logout-failed',
  )
  const log = vi.spyOn(uppy, 'log')
  const error = new Error('Script blocked')
  vi.stubGlobal('google', undefined)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  using _scripts = vi
    .spyOn(document.head, 'appendChild')
    .mockImplementation((node) => {
      node.dispatchEvent(new ErrorEvent('error', { error }))
      return node
    })
  const { controller, storage, getState } = setup(
    uppy,
    () => 'old',
    'drive',
    picker,
  )
  await controller.init()
  await expect(controller.logout()).resolves.toBeUndefined()
  expect(log).toHaveBeenCalledWith(error)
  expect(storage.removeItem).toHaveBeenCalledTimes(1)
  expect(getState()).toEqual({ accessToken: null, loading: false })
})

it('ignores an account chosen after logout', async () => {
  using uppy = new Core()
  const { chooser, fetch, revoke } = mockGoogle()
  const { controller, getState, storage } = setup(uppy, () => 'old')
  const switching = controller.switchAccount()
  const account = await chooser()
  await controller.logout()
  account.callback({ access_token: 'late' })
  await switching

  expect(getState()).toEqual({ accessToken: null, loading: false })
  expect(revoke).toHaveBeenCalledWith('old', expect.any(Function))
  expect(storage.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['show', 'switchAccount'] as const)(
  'logout stops an in-flight %s',
  async (method) => {
    using uppy = new Core()
    const { chooser, open, fetch, revoke } = mockGoogle()
    const { controller, getState, storage } = setup(uppy, () => 'old', 'photos')
    const response = Promise.withResolvers<Response>()
    fetch.mockReturnValueOnce(response.promise)
    const showing = controller[method]()
    if (method === 'switchAccount') {
      const account = await chooser()
      account.callback({ access_token: 'new' })
    }
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await controller.logout()
    response.resolve(
      Response.json({ pickerUri: 'https://picker.example.com/late' }),
    )
    await showing

    expect(open).not.toHaveBeenCalled()
    expect(getState()).toEqual({ accessToken: null, loading: false })
    expect(storage.removeItem).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(
      method === 'show' ? 'old' : 'new',
      expect.any(Function),
    )
  },
)

it('does not open a Drive picker still validating the previous account after a sibling switch', async () => {
  using uppy = new Core()
  const { drivePickers, fetch, switchAccount } = mockGoogle()
  const { controller, createController } = setup(uppy, () => 'old')
  const validation = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(validation.promise)
  const showing = controller.show()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  await switchAccount(createController())
  validation.resolve(Response.json({}))
  await showing

  expect(drivePickers.map(({ token }) => token)).toEqual(['new'])
  expect(uppy.getFiles()).toHaveLength(0)
  await controller.show()
  expect(drivePickers.map(({ token }) => token)).toEqual(['new', 'new'])
})

it('ignores callbacks from an open Drive picker after a sibling switches accounts', async () => {
  using uppy = new Core()
  const { drivePickers, switchAccount } = mockGoogle()
  const { controller, createController } = setup(uppy, () => 'old')
  await controller.show()
  const old = drivePickers[0]
  await switchAccount(createController())
  old.callback({ action: 'picked', docs: [{ id: 'old', name: 'old.jpg' }] })
  await Promise.resolve()
  expect(uppy.getFiles()).toHaveLength(0)
  expect(old.dispose).toHaveBeenCalledOnce()
})

it('ignores sign-in after a sibling logs out while the token is still null', async () => {
  using uppy = new Core()
  const { chooser, open } = mockGoogle()
  const { controller, createController, getState, storage } = setup(
    uppy,
    () => null,
    'photos',
  )
  const sibling = createController()
  await sibling.init()
  const showing = controller.show()
  const account = await chooser()
  await sibling.logout()
  expect(getState()).toEqual({ accessToken: null, loading: false })
  account.callback({ access_token: 'late' })
  await showing
  expect(getState()).toEqual({ accessToken: null, loading: false })
  expect(storage.setItem).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})

it('keeps an active sign-in when a sibling unmounts', async () => {
  using uppy = new Core()
  const { chooser, open } = mockGoogle()
  const { controller, createController, getState, storage } = setup(
    uppy,
    () => null,
    'photos',
  )
  const sibling = createController()
  await sibling.init()
  const showing = controller.show()
  const account = await chooser()
  sibling.reset()
  expect(getState().loading).toBe(true)
  account.callback({ access_token: 'new' })
  await showing
  expect(getState()).toEqual({ accessToken: 'new', loading: false })
  expect(storage.setItem).toHaveBeenCalledWith(
    'uppy:google-photos-picker:accessToken',
    'new',
  )
  expect(open).toHaveBeenCalledWith('https://picker.example.com/new')
  controller.reset()
  expect(getState()).toEqual({ accessToken: undefined, loading: false })
})

it('does not let a second hook hydrate over an active sign-in or leave it loading', async () => {
  using uppy = new Core()
  const { chooser } = mockGoogle()
  const read = Promise.withResolvers<string | null>()
  const getItem = vi
    .fn<AsyncStore['getItem']>()
    .mockReturnValueOnce(null)
    .mockReturnValue(read.promise)
  const { controller, createController, getState } = setup(
    uppy,
    getItem,
    'photos',
  )
  const showing = controller.show()
  const account = await chooser()
  const initializing = createController().init()
  read.resolve('stale')
  await initializing
  account.callback({ access_token: 'new' })
  await showing
  expect(getState()).toEqual({ accessToken: 'new', loading: false })
})

it('stays loading while another controller is still authorizing', async () => {
  using uppy = new Core()
  const { chooser } = mockGoogle()
  const { controller, createController, getState } = setup(
    uppy,
    () => null,
    'photos',
  )
  const showing = controller.show()
  const first = await chooser()
  const other = createController().show()
  const second = await chooser(1)
  first.error_callback({ type: 'popup_closed' })
  await showing
  expect(getState().loading).toBe(true)
  second.error_callback({ type: 'popup_closed' })
  await other
  expect(getState().loading).toBe(false)
})

it('releases a pending Drive folder when switching accounts in the same controller', async () => {
  using uppy = new Core()
  const { drivePickers, fetch, switchAccount } = mockGoogle()
  const { controller, getState } = setup(uppy, () => 'old')
  await controller.show()
  const folder = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(folder.promise)
  drivePickers[0].pickFolder()
  expect(getState().loading).toBe(true)
  await switchAccount(controller)
  expect(getState()).toEqual({ accessToken: 'new', loading: false })
  folder.resolve(Response.json({ files: [{ id: 'old', name: 'old.jpg' }] }))
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
})

it('keeps Drive loading until the picked folder finishes after token persistence', async () => {
  using uppy = new Core()
  const { drivePickers, fetch, switchAccount } = mockGoogle()
  const { controller, getState, storage } = setup(uppy, () => 'old')
  const write = Promise.withResolvers<void>()
  storage.setItem.mockReturnValueOnce(write.promise)
  const switching = switchAccount(controller)
  await vi.waitFor(() => expect(drivePickers).toHaveLength(1))
  const folder = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(folder.promise)
  drivePickers[0].pickFolder()
  write.resolve()
  await switching
  expect(getState().loading).toBe(true)
  folder.resolve(Response.json({ files: [{ id: 'photo', name: 'photo.jpg' }] }))
  await vi.waitFor(() => expect(getState().loading).toBe(false))
  expect(uppy.getFiles()[0].name).toBe('photo.jpg')
})

it('retries a blocked Photos popup synchronously and polls only after it opens', async () => {
  using uppy = new Core()
  const { switchAccount, open, fetch } = mockGoogle()
  const log = vi.spyOn(uppy, 'log')
  vi.useFakeTimers()
  const { controller, getState, storage } = setup(uppy, () => 'old', 'photos')
  open.mockReturnValueOnce(null)
  await switchAccount(controller)
  expect(getState()).toEqual({ accessToken: 'new', loading: false })
  expect(storage.setItem).toHaveBeenCalledWith(
    'uppy:google-photos-picker:accessToken',
    'new',
  )
  await vi.advanceTimersByTimeAsync(1500)
  expect(fetch).toHaveBeenCalledOnce()
  expect(log).toHaveBeenCalledWith(
    'Google Photos Picker popup was blocked by the browser',
    'warning',
  )

  open.mockClear()
  const retry = controller.show()
  expect(controller.show()).toBe(retry)
  expect(open).toHaveBeenCalledWith('https://picker.example.com/new')
  await retry
  expect(fetch).toHaveBeenCalledOnce()
  fetch
    .mockResolvedValueOnce(Response.json({ mediaItemsSet: true }))
    .mockResolvedValueOnce(
      Response.json({
        mediaItems: [
          {
            id: 'photo',
            type: 'PHOTO',
            mediaFile: {
              filename: 'photo.jpg',
              mimeType: 'image/jpeg',
              baseUrl: 'https://picker.example.com/photo',
              mediaFileMetadata: { width: 1, height: 1 },
            },
          },
        ],
      }),
    )
  await vi.advanceTimersByTimeAsync(1000)
  await vi.waitFor(() => expect(uppy.getFiles()).toHaveLength(1))
  expect(uppy.getFiles()[0].name).toBe('photo.jpg')
})

it('offers Switch account alongside Log out and disables it while choosing', async () => {
  using uppy = new Core()
  const { chooser, requestAccessToken } = mockGoogle()
  uppy.setOptions({
    locale: { strings: { pluginNameGooglePhotosPicker: 'Google Photos' } },
  })
  const root = document.body.appendChild(document.createElement('div'))
  onTestFinished(() => {
    render(null, root)
    root.remove()
  })
  let state: GooglePickerState = { accessToken: undefined, loading: false }
  render(
    h(GooglePickerView, {
      uppy,
      i18n: uppy.i18n,
      pickerType: 'photos',
      requestClientId: 'GooglePhotosPicker',
      clientId: 'client-id',
      companionUrl: 'https://companion.example.com',
      storage: { getItem: () => 'old', setItem: vi.fn(), removeItem: vi.fn() },
      getPluginState: () => state,
      setPluginState: (patch) => {
        state = { ...state, ...patch }
        uppy.setState({ plugins: { GooglePhotosPicker: state } })
      },
    }),
    root,
  )

  const button = page.getByRole('button', { name: 'Switch account' })
  await expect
    .element(page.getByRole('button', { name: 'Log out' }))
    .toBeVisible()
  await expect.element(button).toBeEnabled()
  await button.click()
  const account = await chooser()
  expect(requestAccessToken).toHaveBeenCalledWith({ prompt: 'select_account' })
  await expect.element(button).toBeDisabled()
  expect(root.querySelector('[role="status"]')?.textContent).toBe(
    'Please wait...',
  )
  account.error_callback({ type: 'popup_closed' })
  await expect.element(button).toBeEnabled()
  expect(root.textContent).not.toContain('Please wait...')
})

it('isolates independent picker plugins on the same Uppy instance', async () => {
  using uppy = new Core()
  const { open } = mockGoogle()
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      id: 'session-a',
      pickerUri: 'https://picker.example.com/a',
      pollingConfig: { pollInterval: '60s', timeoutIn: '600s' },
    }),
  )
  let stateA: GooglePickerState = { accessToken: 'tok-a', loading: false }
  let stateB: GooglePickerState = { accessToken: 'tok-b', loading: false }
  const makeController = (
    requestClientId: string,
    getState: () => GooglePickerState,
    setState: (s: GooglePickerState) => void,
  ) => {
    const controller = googlePicker.createGooglePickerController({
      uppy,
      pickerType: 'photos',
      clientId: 'client-id',
      requestClientId,
      companionUrl: 'https://companion.example.com',
      store: googlePicker.createGooglePickerStoreAdapter({
        uppy,
        getPluginState: getState,
        setPluginState: (patch) => setState({ ...getState(), ...patch }),
      }),
      storage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
    })
    onTestFinished(() => controller.reset())
    return controller
  }

  const pluginA = makeController(
    'GooglePhotosA',
    () => stateA,
    (s) => {
      stateA = s
    },
  )
  const pluginB = makeController(
    'GooglePhotosB',
    () => stateB,
    (s) => {
      stateB = s
    },
  )

  await pluginA.show()
  expect(open).toHaveBeenCalledTimes(1)
  const popup = open.mock.results[0].value as {
    close: ReturnType<typeof vi.fn>
  }
  await pluginB.logout()

  expect(popup.close).not.toHaveBeenCalled()
  expect(stateA.accessToken).toBe('tok-a')
  expect(stateB.accessToken).toBeNull()
})

it('keeps loading true during logout until revocation settles', async () => {
  using uppy = new Core()
  mockGoogle()
  let finishRevoke: (() => void) | undefined
  vi.stubGlobal('google', {
    ...(globalThis as any).google,
    accounts: {
      oauth2: {
        ...(globalThis as any).google.accounts.oauth2,
        revoke: (_token: string, done: () => void) => {
          finishRevoke = done
        },
      },
    },
  })
  const { controller, getState } = setup(uppy, () => 'old-token', 'photos')
  await controller.init()

  const loggingOut = controller.logout()
  await vi.waitFor(() => expect(finishRevoke).toBeTypeOf('function'))
  expect(getState().accessToken).toBeNull()
  expect(getState().loading).toBe(true)

  finishRevoke!()
  await loggingOut
  expect(getState().loading).toBe(false)
})

it('preserves polling for an already open Photos session when reopening is blocked', async () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  using uppy = new Core()
  const { open } = mockGoogle()
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json({
        id: 'session-1',
        pickerUri: 'https://picker.example.com/1',
        pollingConfig: { pollInterval: '1s', timeoutIn: '60s' },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        id: 'session-1',
        pickerUri: 'https://picker.example.com/1',
        mediaItemsSet: true,
        pollingConfig: { pollInterval: '1s', timeoutIn: '60s' },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        mediaItems: [
          {
            id: 'item-1',
            type: 'PHOTO',
            mediaFile: {
              filename: 'kept.jpg',
              mimeType: 'image/jpeg',
              baseUrl: 'https://picker.example.com/kept',
              mediaFileMetadata: { width: 1, height: 1 },
            },
          },
        ],
      }),
    )
  const { controller } = setup(uppy, () => 'tok', 'photos')
  await controller.show()
  expect(open).toHaveBeenCalledTimes(1)

  open.mockReturnValueOnce(null)
  await controller.show()

  await vi.advanceTimersByTimeAsync(1000)
  await vi.waitFor(() => expect(uppy.getFiles()).toHaveLength(1))
  expect(uppy.getFiles()[0].name).toBe('kept.jpg')
  expect(fetchSpy).toHaveBeenCalledTimes(3)
})

it('keeps an explicit switchAccount selection if a sibling clears an expired token', async () => {
  using uppy = new Core()
  const { chooser, open } = mockGoogle()
  const validate = Promise.withResolvers<Response>()
  vi.spyOn(globalThis, 'fetch')
    .mockReturnValueOnce(validate.promise)
    .mockResolvedValue(
      Response.json({
        id: 'session-new',
        pickerUri: 'https://picker.example.com/new',
        pollingConfig: { pollInterval: '60s', timeoutIn: '600s' },
      }),
    )

  let sharedState: GooglePickerState = { accessToken: 'old', loading: false }
  const storage = {
    getItem: () => 'old',
    setItem: vi.fn(),
    removeItem: vi.fn(),
  }
  const make = () => {
    const controller = googlePicker.createGooglePickerController({
      uppy,
      pickerType: 'photos',
      clientId: 'client-id',
      requestClientId: 'GooglePhotosPicker',
      companionUrl: 'https://companion.example.com',
      store: googlePicker.createGooglePickerStoreAdapter({
        uppy,
        getPluginState: () => sharedState,
        setPluginState: (patch) => {
          sharedState = { ...sharedState, ...patch }
        },
      }),
      storage,
    })
    onTestFinished(() => controller.reset())
    return controller
  }

  const first = make()
  const second = make()
  const firstShow = first.show()
  const switching = second.switchAccount()
  const secondChooser = await chooser()

  // First controller receives 401 on the old token and clears it to null.
  validate.resolve(
    Response.json({ error: { status: 'UNAUTHENTICATED' } }, { status: 401 }),
  )
  await vi.waitFor(() => expect(sharedState.accessToken).toBeNull())
  const firstReauth = await chooser(1)

  // User finishes selecting the new account on second controller.
  secondChooser.callback({ access_token: 'new-token' })
  await switching

  // Even if first controller's reauth settles later, it is ignored.
  firstReauth.callback({ access_token: 'stale-reauth' })
  await firstShow

  expect(sharedState.accessToken).toBe('new-token')
  expect(open).toHaveBeenCalledWith('https://picker.example.com/new')
})
