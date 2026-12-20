import Core from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import RemoteSources from '@uppy/remote-sources'
import { describe, expect, it } from 'vitest'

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

  it('keeps individual source overrides when the global locale changes', () => {
    using core = new Core().use(RemoteSources, {
      companionUrl: 'https://example.com',
      sources: ['Url'],
    })
    core.getPlugin('Url')!.setOptions({
      locale: { strings: { failedToFetch: 'Link fallback' } },
    })

    core.setOptions({ locale: { strings: { cancel: 'Stop' } } })

    const link = core.getPlugin('Url')!
    expect(link.i18n('cancel')).toBe('Stop')
    expect(link.i18n('failedToFetch')).toBe('Link fallback')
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
