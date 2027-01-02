import type { CompanionFile } from '../../lib/utils/index.js'

import { expect, it } from 'vitest'

import BasePlugin from '../../lib/BasePlugin.js'
import Core from '../../lib/index.js'
import { ProviderViews } from '../../lib/provider-views/index.js'
import addFiles from '../../lib/provider-views/utils/addFiles.js'
import getCheckedFilesWithPaths from '../../lib/provider-views/utils/PartialTreeUtils/getCheckedFilesWithPaths.js'

const item = (id: string, name: string, isFolder: boolean) =>
  ({
    id,
    name,
    requestPath: id,
    isFolder,
    icon: isFolder ? 'folder' : 'file',
    mimeType: isFolder ? undefined : 'text/plain',
  }) as CompanionFile

class FakeProvider extends BasePlugin<any, any, any, any> {
  rootFolderId = 'root'

  provider: any

  view: any

  constructor(uppy: Core<any, any>, providerName: string) {
    super(uppy)
    this.id = providerName
    this.opts = { companionUrl: 'https://companion.test' }
    this.provider = {
      provider: providerName,
      name: providerName,
      fileUrl: (path: string) => `https://companion.test/get/${path}`,
      list: async (path: string) => ({
        username: 'tester',
        nextPagePath: null,
        items:
          path === 'shared-with-me'
            ? [item('x.txt', 'x.txt', false)]
            : [item('shared-with-me', 'Shared with me', true)],
      }),
    }
    this.view = new ProviderViews(this as any, { provider: this.provider })
  }
}

const names = (nodes: any[]) => nodes.map((node) => node.data.name)

const french = {
  strings: { sharedWithMe: 'Partagés avec moi' },
  pluralize: () => 0 as const,
}

it('shows the translated name of the Google Drive "Shared with me" folder', async () => {
  using uppy = new Core({ locale: french })
  const drive = new FakeProvider(uppy, 'drive')
  const other = new FakeProvider(uppy, 'dropbox')
  await drive.view.openFolder('root')
  await other.view.openFolder('root')

  expect(names(drive.view.getDisplayedPartialTree())).toEqual([
    'Partagés avec moi',
  ])
  expect(names(other.view.getDisplayedPartialTree())).toEqual([
    'Shared with me',
  ])

  await drive.view.openFolder('shared-with-me')
  expect(names(drive.view.getBreadcrumbs().slice(1))).toEqual([
    'Partagés avec moi',
  ])
})

it('keeps Companion’s name in upload paths and follows locale changes', async () => {
  using uppy = new Core({ locale: french })
  const drive = new FakeProvider(uppy, 'drive')
  await drive.view.openFolder('root')
  const [folder] = drive.view.getDisplayedPartialTree()
  await drive.view.openFolder('shared-with-me')
  drive.view.toggleCheckbox(
    folder,
    false,
    drive.getPluginState().partialTree.filter((n: any) => n.type !== 'root'),
  )

  const [file] = getCheckedFilesWithPaths(drive.getPluginState().partialTree)
  expect(file.relDirPath).toBe('Shared with me/x.txt')

  uppy.setOptions({
    locale: {
      strings: { sharedWithMe: 'Compartidos conmigo' },
      pluralize: () => 0,
    },
  })
  expect(names(drive.view.getBreadcrumbs().slice(1))).toEqual([
    'Compartidos conmigo',
  ])
})

it('says how many selected files already exist', () => {
  using uppy = new Core()
  const drive = new FakeProvider(uppy, 'drive')
  const files = ['a.txt', 'b.txt', 'c.txt'].map((id) => item(id, id, false))
  const messages = () => uppy.getState().info.map((info) => info.message)

  addFiles([files[0]], drive, drive.provider)
  addFiles(files, drive, drive.provider)
  expect(uppy.getFiles()).toHaveLength(3)
  expect(messages()).toContain('Not adding 1 file because it already exists')
  expect(messages()).toContain('Added 2 file(s)')

  addFiles(files, drive, drive.provider)
  expect(messages()).toContain('Not adding 3 files because they already exist')
})

it('replaces a failed file that is selected again, with whenFull: replace', () => {
  using uppy = new Core({
    restrictions: { maxNumberOfFiles: 1, whenFull: 'replace' },
  })
  const drive = new FakeProvider(uppy, 'drive')
  const file = item('a.txt', 'a.txt', false)
  addFiles([file], drive, drive.provider)
  const [{ id }] = uppy.getFiles()
  uppy.setFileState(id, { error: 'failed' })

  expect(addFiles([file], drive, drive.provider)).toBe(true)

  expect(uppy.getFiles()).toHaveLength(1)
  expect(uppy.getFile(id).error).toBeUndefined()
  const messages = uppy.getState().info.map((info) => info.message)
  expect(messages).not.toContain('Not adding 1 file because it already exists')
})
