import type { CompanionFile } from '../../lib/utils/index.js'

import { expect, it } from 'vitest'

import BasePlugin from '../../lib/BasePlugin.js'
import Core from '../../lib/index.js'
import { ProviderViews } from '../../lib/provider-views/index.js'

const folder = (id: string, name: string) =>
  ({
    id,
    name,
    requestPath: id,
    isFolder: true,
    icon: 'folder',
  }) as CompanionFile

class FakeProvider extends BasePlugin<any, any, any, any> {
  rootFolderId = 'root'

  provider: any

  view: any

  constructor(uppy: Core<any, any>, providerName: string) {
    super(uppy)
    this.id = providerName
    this.provider = {
      provider: providerName,
      list: async () => ({
        username: 'tester',
        nextPagePath: null,
        items: [folder('shared-with-me', 'Shared with me')],
      }),
    }
    this.view = new ProviderViews(this as any, { provider: this.provider })
  }
}

const listedNames = (plugin: FakeProvider) =>
  plugin
    .getPluginState()
    .partialTree.filter((node: any) => node.type !== 'root')
    .map((node: any) => node.data.name)

it('shows the translated name of the Google Drive "Shared with me" folder', async () => {
  using uppy = new Core({
    locale: {
      strings: { sharedWithMe: 'Partagés avec moi' },
      pluralize: () => 0,
    },
  })
  const drive = new FakeProvider(uppy, 'drive')
  const other = new FakeProvider(uppy, 'dropbox')
  await drive.view.openFolder('root')
  await other.view.openFolder('root')
  expect(listedNames(drive)).toEqual(['Partagés avec moi'])
  expect(listedNames(other)).toEqual(['Shared with me'])
})
