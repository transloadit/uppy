import Core from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import RemoteSources from '@uppy/remote-sources'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

describe('RemoteSources', () => {
  it('should install RemoteSources with default options', () => {
    expect(() => {
      using core = new Core()
      core.use(Dashboard)
      core.use(RemoteSources, { companionUrl: 'https://example.com' })
    }).not.toThrow()
  })

  it('should throw when a companionUrl is not specified', () => {
    expect(() => {
      using core = new Core()
      core.use(Dashboard)
      // @ts-expect-error companionUrl is missing
      core.use(RemoteSources, { sources: ['Webcam'] })
    }).toThrow(
      new Error(
        'Please specify companionUrl for RemoteSources to work, see https://uppy.io/docs/remote-sources#companionUrl',
      ),
    )
  })

  it('should throw when trying to use a plugin which is not included in RemoteSources', () => {
    expect(() => {
      using core = new Core()
      core.use(Dashboard)
      core.use(RemoteSources, {
        companionUrl: 'https://example.com',
        // @ts-expect-error test invalid
        sources: ['Webcam'],
      })
    }).toThrow(
      'Invalid plugin: "Webcam" is not one of: Box, Dropbox, Facebook, GoogleDrive, OneDrive, Unsplash, Url, or Zoom.',
    )
  })

  it('updates source titles while keeping individual locale overrides', async () => {
    using core = new Core()
      .use(Dashboard, { inline: true, target: document.body })
      .use(RemoteSources, {
        companionUrl: 'https://example.com',
        sources: ['Url'],
      })
    core.getPlugin('Url')!.setOptions({
      locale: { strings: { failedToFetch: 'Link fallback' } },
    })

    core.setOptions({ locale: { strings: { pluginNameUrl: 'Web link' } } })

    const link = core.getPlugin('Url')!
    expect(link.i18n('failedToFetch')).toBe('Link fallback')
    expect(link.title).toBe('Web link')
    await page.getByRole('tab', { name: 'Web link' }).click()
    await expect
      .element(page.getByRole('heading', { name: 'Import from Web link' }))
      .toBeVisible()
  })

  it('refreshes restrictions on cached files only when given a locale', async () => {
    using core = new Core({ restrictions: { allowedFileTypes: ['.png'] } }).use(
      RemoteSources,
      { companionUrl: 'https://example.com', sources: ['Box'] },
    )
    const file = async () => {
      const box = core.getPlugin('Box')!
      vi.spyOn(box.provider, 'list').mockResolvedValue({
        items: [{ name: 'file.txt', requestPath: 'file', isFolder: false }],
        nextPagePath: null,
      })
      await box.view.openFolder(null)
      return box
        .getPluginState()
        .partialTree.find((node) => node.type === 'file')
    }

    expect((await file())?.restrictionError).toBe('You can only upload: .png')
    core.setOptions({
      locale: {
        strings: { youCanOnlyUploadFileTypes: 'Only %{types} allowed' },
      },
    })
    expect((await file())?.restrictionError).toBe('Only .png allowed')
    core.setOptions({
      locale: { strings: {} },
      restrictions: { allowedFileTypes: ['.txt'] },
    })
    const allowed = await file()
    expect(allowed?.restrictionError).toBeNull()

    const box = core.getPlugin('Box')!
    box.view.toggleCheckbox(allowed!, false)
    expect(box.view.getSelectedAmount()).toBe(1)
    core.setOptions({ locale: undefined })
    expect(core.getPlugin('Box')!.view.getSelectedAmount()).toBe(1)
  })

  it('should pass companionKeysParams', () => {
    using core = new Core()
    const companionKeysParams = {
      GoogleDrive: { key: 'google', credentialsName: 'google' },
    }
    core.use(Dashboard)
    core.use(RemoteSources, {
      companionUrl: 'https://example.com',
      companionKeysParams,
    })
    expect(core.getPlugin('GoogleDrive')?.opts.companionKeysParams).toEqual(
      companionKeysParams.GoogleDrive,
    )
  })
})
