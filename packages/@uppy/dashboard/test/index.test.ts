import type { UIPlugin } from '@uppy/core'

import Core from '@uppy/core'
import GoogleDrivePlugin from '@uppy/google-drive'
import Url from '@uppy/url'
import WebcamPlugin from '@uppy/webcam'
import { describe, expect, it, vi } from 'vitest'

import DashboardPlugin from '../lib/index.js'

describe('Dashboard', () => {
  it('works without any remote provider plugins', () => {
    using core = new Core()

    expect(() => {
      core.use(DashboardPlugin, {
        inline: true,
        target: 'body',
      })
    }).not.toThrow()
  })

  it('works when targeting remote provider plugins using `target`', () => {
    using core = new Core()
    expect(() => {
      core.use(DashboardPlugin, {
        inline: true,
        target: 'body',
      })
      core.use(GoogleDrivePlugin, {
        target: DashboardPlugin,
        companionUrl: 'https://fake.uppy.io/',
      })
    }).not.toThrow()
  })

  it('works when passing plugins in `plugins` array', () => {
    using core = new Core()
    core.use(GoogleDrivePlugin, { companionUrl: 'https://fake.uppy.io/' })

    expect(() => {
      core.use(DashboardPlugin, {
        inline: true,
        target: 'body',
        plugins: ['GoogleDrive'],
      })
    }).not.toThrow()
  })

  it('should automatically add plugins which have no target', () => {
    using core = new Core()
    core.use(Url, { companionUrl: 'https://companion.uppy.io' })
    core.use(DashboardPlugin, { inline: false })
    core.use(WebcamPlugin)

    const dashboardPlugins = core.getState().plugins.Dashboard!
      .targets as UIPlugin<any, any, any>[]

    // two built-in plugins + these ones below
    expect(dashboardPlugins.length).toEqual(2)
    expect(dashboardPlugins.some((plugin) => plugin.id === 'Url')).toEqual(true)
    expect(dashboardPlugins.some((plugin) => plugin.id === 'Webcam')).toEqual(
      true,
    )
  })

  it('should not automatically add plugins which have a non-Dashboard target', () => {
    using core = new Core()
    WebcamPlugin.prototype.start = () => Promise.resolve()
    core.use(Url, { companionUrl: 'https://companion.uppy.io' })
    core.use(DashboardPlugin, { inline: false })
    core.use(WebcamPlugin, { target: 'body' })

    const dashboardPlugins = core.getState().plugins.Dashboard!
      .targets as UIPlugin<any, any, any>[]

    // two built-in plugins + these ones below
    expect(dashboardPlugins.length).toEqual(1)
    expect(dashboardPlugins.some((plugin) => plugin.id === 'Url')).toEqual(true)
    expect(dashboardPlugins.some((plugin) => plugin.id === 'Webcam')).toEqual(
      false,
    )
  })

  it('should change options on the fly', () => {
    using core = new Core()
    core.use(DashboardPlugin, {
      inline: true,
      target: 'body',
    })

    core.getPlugin('Dashboard')!.setOptions({
      width: 300,
    })

    expect(core.getPlugin('Dashboard')!.opts.width).toEqual(300)
  })

  it('should use updated locale from Core, when it’s set via Core’s setOptions()', () => {
    using core = new Core()
    core.use(DashboardPlugin, {
      inline: true,
      target: 'body',
    })

    core.setOptions({
      locale: {
        strings: {
          myDevice: 'Май дивайс',
        },
      },
    })

    expect(core.getPlugin('Dashboard')!.i18n('myDevice')).toEqual('Май дивайс')
  })

  describe('closeAfterFinish', () => {
    function setup({
      beforeDashboard = () => {},
      emitSuccess = true,
    }: {
      beforeDashboard?: (core: Core) => void
      emitSuccess?: boolean
    } = {}) {
      const core = new Core()
      const failing = new Set<string>()
      const held: (() => void)[] = []
      let hold = false
      core.addUploader(async (fileIDs) => {
        if (hold) await new Promise<void>((resolve) => held.push(resolve))
        for (const id of fileIDs) {
          const file = core.getFile(id)
          if (!file) continue
          if (failing.has(id)) {
            core.emit('upload-error', file, new Error('fail'))
          } else if (emitSuccess) {
            core.emit('upload-success', file, {
              status: 200,
              body: {},
              uploadURL: 'https://example.com',
            })
          }
        }
      })
      const filesAtClose: number[] = []
      beforeDashboard(core)
      core.use(DashboardPlugin, {
        inline: false,
        closeAfterFinish: true,
        onRequestCloseModal: () => {
          filesAtClose.push(core.getFiles().length)
        },
      })
      const add = (name: string) =>
        core.addFile({ name, type: 'text/plain', data: new Blob([name]) })
      return {
        core,
        failing,
        add,
        holdUploads: () => {
          hold = true
        },
        release: () => {
          for (const resolve of held.splice(0)) resolve()
        },
        closeRequests: () => filesAtClose.length,
        filesAtClose,
      }
    }

    it('waits until every failed file has been retried successfully', async () => {
      const t = setup()
      using core = t.core
      const a = t.add('a.txt')
      const b = t.add('b.txt')
      t.failing.add(a)
      t.failing.add(b)
      await core.upload()
      t.failing.clear()

      await core.retryUpload(a)
      // A late close would come within a tick.
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(t.closeRequests()).toBe(0)

      await core.retryUpload(b)
      expect(t.closeRequests()).toBe(1)
    })

    it('closes once when retries finish in the same tick', async () => {
      const t = setup()
      using core = t.core
      const a = t.add('a.txt')
      const b = t.add('b.txt')
      t.failing.add(a)
      t.failing.add(b)
      await core.upload()
      t.failing.clear()

      t.holdUploads()
      const retries = Promise.all([core.retryUpload(a), core.retryUpload(b)])
      await vi.waitFor(() =>
        expect(Object.keys(core.getState().currentUploads)).toHaveLength(2),
      )
      t.release()
      await retries
      expect(t.closeRequests()).toBe(1)
    })

    it('does not close when a retry is cancelled', async () => {
      const t = setup()
      using core = t.core
      const a = t.add('a.txt')
      t.failing.add(a)
      await core.upload()
      t.failing.clear()

      t.holdUploads()
      const retry = core.retryUpload(a)
      core.cancelAll()
      t.release()
      await retry
      // A late close would come within a tick.
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(t.closeRequests()).toBe(0)
    })

    it('still closes when a complete listener clears the files first', async () => {
      const t = setup({
        // Registered before Dashboard's own listener, so it runs first.
        beforeDashboard: (c) => c.on('complete', () => c.clear()),
      })
      using core = t.core
      t.add('a.txt')

      await core.upload()
      expect(t.filesAtClose).toEqual([0])
    })

    it('closes after an uploader that resolves without upload-success', async () => {
      const t = setup({ emitSuccess: false })
      using core = t.core
      t.add('a.txt')

      await core.upload()
      expect(t.closeRequests()).toBe(1)
    })

    it('closes after an upload that intentionally had no files', async () => {
      const t = setup()
      using core = t.core

      await core.upload()
      expect(t.closeRequests()).toBe(1)
    })

    it('does not close when a retry is removed while another file is done', async () => {
      const t = setup()
      using core = t.core
      t.add('a.txt')
      const b = t.add('b.txt')
      t.failing.add(b)
      await core.upload()
      t.failing.clear()

      t.holdUploads()
      const retry = core.retryUpload(b)
      core.removeFile(b)
      t.release()
      await retry
      // A late close would come within a tick.
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(t.closeRequests()).toBe(0)
    })

    it('does not close while an added file is still waiting to upload', async () => {
      const t = setup()
      using core = t.core
      const a = t.add('a.txt')
      t.failing.add(a)
      await core.upload()
      t.failing.clear()
      t.add('b.txt')

      await core.retryUpload(a)
      // A late close would come within a tick.
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(t.closeRequests()).toBe(0)
    })
  })

  it('should accept a callback as `metaFields` option', () => {
    using core = new Core()
    expect(() => {
      core.use(DashboardPlugin, {
        metaFields: (file: any) => {
          const fields = [{ id: 'name', name: 'File name' }]
          if (file.type.startsWith('image/')) {
            fields.push({ id: 'location', name: 'Photo Location' })
            fields.push({ id: 'alt', name: 'Alt text' })
          }
          return fields
        },
      })
    }).not.toThrow()
  })

  describe('My Device acquirer respects fileManagerSelectionType', () => {
    // `showNativePhotoCameraButton: true` is used to force the My Device tab
    // to render — Dashboard hides it when it would be the only entry in the list
    // (see `hasOnlyMyDevice` in AddFiles.tsx).
    const mountDashboard = (
      fileManagerSelectionType: 'files' | 'folders' | 'both',
    ) => {
      document.body.innerHTML = ''
      const core = new Core()
      core.use(DashboardPlugin, {
        inline: true,
        target: 'body',
        fileManagerSelectionType,
        showNativePhotoCameraButton: true,
      })
      return core
    }

    const getInputs = () => {
      const fileInput = document.querySelector<HTMLInputElement>(
        '.uppy-Dashboard-input:not([webkitdirectory])',
      )!
      const folderInput = document.querySelector<HTMLInputElement>(
        '.uppy-Dashboard-input[webkitdirectory]',
      )!
      return { fileInput, folderInput }
    }

    const clickMyDeviceTab = () => {
      const tab = document.querySelector<HTMLButtonElement>(
        '[data-uppy-acquirer-id="MyDevice"] button[role="tab"]',
      )!
      tab.click()
    }

    it('triggers the folder input when set to "folders"', () => {
      using _core = mountDashboard('folders')
      const { fileInput, folderInput } = getInputs()

      let fileClicked = false
      let folderClicked = false
      fileInput.addEventListener('click', () => {
        fileClicked = true
      })
      folderInput.addEventListener('click', () => {
        folderClicked = true
      })

      clickMyDeviceTab()

      expect(folderClicked).toBe(true)
      expect(fileClicked).toBe(false)
    })

    it('triggers the file input when set to "files"', () => {
      using _core = mountDashboard('files')
      const { fileInput, folderInput } = getInputs()

      let fileClicked = false
      let folderClicked = false
      fileInput.addEventListener('click', () => {
        fileClicked = true
      })
      folderInput.addEventListener('click', () => {
        folderClicked = true
      })

      clickMyDeviceTab()

      expect(fileClicked).toBe(true)
      expect(folderClicked).toBe(false)
    })

    // `both` mode intentionally falls back to the file picker because a single
    // HTML <input> cannot be webkitdirectory and not at the same time. The
    // folder picker remains reachable via the tagline "browse folders" link.
    it('falls back to the file input when set to "both"', () => {
      using _core = mountDashboard('both')
      const { fileInput, folderInput } = getInputs()

      let fileClicked = false
      let folderClicked = false
      fileInput.addEventListener('click', () => {
        fileClicked = true
      })
      folderInput.addEventListener('click', () => {
        folderClicked = true
      })

      clickMyDeviceTab()

      expect(fileClicked).toBe(true)
      expect(folderClicked).toBe(false)
    })
  })
})
