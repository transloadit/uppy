import type { Body, Meta } from '@uppy/core'

import type { DefinePluginOpts, PluginOpts } from '../lib/BasePlugin.js'
import type { State } from '../lib/Uppy.js'
import type { Locale } from '../lib/utils/index.js'

import { prettierBytes } from '@transloadit/prettier-bytes'
import { afterEach, describe, expect, it, vi } from 'vitest'

import sampleImage from '../../compressor/fixtures/image.jpg'
import BasePlugin from '../lib/BasePlugin.js'
import Core from '../lib/index.js'
import { debugLogger } from '../lib/loggers.js'
import { RestrictionError } from '../lib/Restricter.js'
import UIPlugin from '../lib/UIPlugin.js'
import ErrorWithCause from '../lib/utils/ErrorWithCause.js'
import NetworkError from '../lib/utils/NetworkError.js'
import AcquirerPlugin1 from './mocks/acquirerPlugin1.js'
import AcquirerPlugin2 from './mocks/acquirerPlugin2.js'
// @ts-expect-error untyped
import DeepFrozenStore from './mocks/DeepFrozenStore.mjs'
import InvalidPlugin from './mocks/invalidPlugin.js'
import InvalidPluginWithoutId from './mocks/invalidPluginWithoutId.js'
import InvalidPluginWithoutType from './mocks/invalidPluginWithoutType.js'

async function fetchTestImage(): Promise<File> {
  const response = await fetch(sampleImage)
  const blob = await response.blob()
  return new File([blob], 'image.jpg', { type: blob.type })
}

describe('src/Core', () => {
  it('should expose a class', () => {
    using core = new Core()
    expect(core.constructor.name).toEqual('Uppy')
  })

  it('should have a string `id` option that defaults to "uppy"', () => {
    using core = new Core()
    expect(core.getID()).toEqual('uppy')

    using core2 = new Core({ id: 'profile' })
    expect(core2.getID()).toEqual('profile')
  })

  describe('plugins', () => {
    it('should add a plugin to the plugin stack', () => {
      using core = new Core()
      core.use(AcquirerPlugin1)
      expect(
        // @ts-expect-error untyped
        Object.keys(core[Symbol.for('uppy test: getPlugins')]('acquirer'))
          .length,
      ).toEqual(1)
    })

    it('should be able to .use() without passing generics again', () => {
      {
        interface TestOpts extends PluginOpts {
          foo?: string
          bar: string
        }
        class TestPlugin<M extends Meta, B extends Body> extends BasePlugin<
          TestOpts,
          M,
          B
        > {
          foo: string

          bar: string

          constructor(uppy: Core<M, B>, opts: TestOpts) {
            super(uppy, opts)
            this.id = 'Test'
            this.type = 'acquirer'
            this.foo = this.opts.foo ?? 'defaultFoo'
            this.bar = this.opts.bar
          }
        }
        // @ts-expect-error missing mandatory option foo
        new Core().use(TestPlugin)
        new Core().use(TestPlugin, { foo: '', bar: '' })
        // @ts-expect-error boolean not allowed
        new Core().use(TestPlugin, { bar: false })
        // @ts-expect-error missing option
        new Core().use(TestPlugin, { foo: '' })
      }

      {
        interface TestOpts extends PluginOpts {
          foo?: string
          bar?: string
        }
        const defaultOptions = {
          foo: 'defaultFoo',
        }
        class TestPlugin<M extends Meta, B extends Body> extends BasePlugin<
          DefinePluginOpts<TestOpts, keyof typeof defaultOptions>,
          M,
          B
        > {
          constructor(uppy: Core<M, B>, opts?: TestOpts) {
            super(uppy, { ...defaultOptions, ...opts })
            this.id = this.opts.id ?? 'Test'
            this.type = 'acquirer'
          }
        }

        new Core().use(TestPlugin)
        new Core().use(TestPlugin, { foo: '', bar: '' })
        new Core().use(TestPlugin, { foo: '' })
        new Core().use(TestPlugin, { bar: '' })
        // @ts-expect-error boolean not allowed
        new Core().use(TestPlugin, { foo: false })
      }
    })

    it('should prevent the same plugin from being added more than once', () => {
      using core = new Core()
      core.use(AcquirerPlugin1)

      expect(() => {
        core.use(AcquirerPlugin1)
      }).toThrowErrorMatchingSnapshot()
    })

    it('should not be able to add an invalid plugin', () => {
      using core = new Core()

      expect(() => {
        // @ts-expect-error expected
        core.use(InvalidPlugin)
      }).toThrowErrorMatchingSnapshot()
    })

    it('should not be able to add a plugin that has no id', () => {
      using core = new Core()

      expect(() =>
        core.use(InvalidPluginWithoutId),
      ).toThrowErrorMatchingSnapshot()
    })

    it('should not be able to add a plugin that has no type', () => {
      using core = new Core()

      expect(() =>
        core.use(InvalidPluginWithoutType),
      ).toThrowErrorMatchingSnapshot()
    })

    it('should return the plugin that matches the specified name', () => {
      using core = new Core()
      expect(core.getPlugin('foo')).toEqual(undefined)

      core.use(AcquirerPlugin1)
      const plugin = core.getPlugin('TestSelector1')
      expect(plugin!.id).toEqual('TestSelector1')
      expect(plugin instanceof UIPlugin)
    })

    it('should call the specified method on all the plugins', () => {
      using core = new Core()
      core.use(AcquirerPlugin1)
      core.use(AcquirerPlugin2)
      core.iteratePlugins((plugin) => {
        // @ts-expect-error
        plugin.run('hello')
      })
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.run.mock
          .calls.length,
      ).toEqual(1)
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.run.mock
          .calls[0],
      ).toEqual(['hello'])
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[1].mocks.run.mock
          .calls.length,
      ).toEqual(1)
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[1].mocks.run.mock
          .calls[0],
      ).toEqual(['hello'])
    })

    it('should uninstall and the remove the specified plugin', () => {
      using core = new Core()
      core.use(AcquirerPlugin1)
      core.use(AcquirerPlugin2)
      expect(
        // @ts-expect-error
        Object.keys(core[Symbol.for('uppy test: getPlugins')]('acquirer'))
          .length,
      ).toEqual(2)

      const plugin = core.getPlugin('TestSelector1')
      core.removePlugin(plugin!)
      expect(
        // @ts-expect-error
        Object.keys(core[Symbol.for('uppy test: getPlugins')]('acquirer'))
          .length,
      ).toEqual(1)
      // @ts-expect-error
      expect(plugin.mocks.uninstall.mock.calls.length).toEqual(1)
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.run.mock
          .calls.length,
      ).toEqual(0)
    })
  })

  describe('state', () => {
    it('should update all the plugins with the new state when the updateAll method is called', () => {
      using core = new Core()
      core.use(AcquirerPlugin1)
      core.use(AcquirerPlugin2)
      core.updateAll({ foo: 'bar' })
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.update
          .mock.calls.length,
      ).toEqual(1)
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.update
          .mock.calls[0],
      ).toEqual([{ foo: 'bar' }])
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[1].mocks.update
          .mock.calls.length,
      ).toEqual(1)
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[1].mocks.update
          .mock.calls[0],
      ).toEqual([{ foo: 'bar' }])
    })

    it('should update the state', () => {
      using core = new Core()
      const stateUpdateEventMock = vi.fn()
      core.on('state-update', stateUpdateEventMock)
      core.use(AcquirerPlugin1)
      core.use(AcquirerPlugin2)

      core.setState({ foo: 'bar', bee: 'boo' })
      core.setState({ foo: 'baar' })

      const newState = {
        bee: 'boo',
        capabilities: {
          individualCancellation: true,
          uploadProgress: true,
          resumableUploads: false,
        },
        files: {},
        currentUploads: {},
        error: null,
        allowNewUpload: true,
        foo: 'baar',
        info: [],
        meta: {},
        plugins: {},
        totalProgress: 0,
        recoveredState: null,
      }

      expect(core.getState()).toEqual(newState)

      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[0].mocks.update
          .mock.calls[1],
      ).toEqual([newState])
      expect(
        // @ts-expect-error
        core[Symbol.for('uppy test: getPlugins')]('acquirer')[1].mocks.update
          .mock.calls[1],
      ).toEqual([newState])

      expect(stateUpdateEventMock.mock.calls.length).toEqual(2)
      // current state
      expect(stateUpdateEventMock.mock.calls[1][0]).toEqual({
        bee: 'boo',
        capabilities: {
          individualCancellation: true,
          uploadProgress: true,
          resumableUploads: false,
        },
        files: {},
        currentUploads: {},
        error: null,
        allowNewUpload: true,
        foo: 'bar',
        info: [],
        meta: {},
        plugins: {},
        totalProgress: 0,
        recoveredState: null,
      })
      // new state
      expect(stateUpdateEventMock.mock.calls[1][1]).toEqual({
        bee: 'boo',
        capabilities: {
          individualCancellation: true,
          uploadProgress: true,
          resumableUploads: false,
        },
        files: {},
        currentUploads: {},
        error: null,
        allowNewUpload: true,
        foo: 'baar',
        info: [],
        meta: {},
        plugins: {},
        totalProgress: 0,
        recoveredState: null,
      })
    })

    it('should get the state', () => {
      using core = new Core()

      core.setState({ foo: 'bar' })

      expect(core.getState()).toMatchObject({ foo: 'bar' })
    })
  })

  it('should cancel all when the `cancelAll` method is called', () => {
    // use DeepFrozenStore in some tests to make sure we are not mutating things
    using core = new Core({
      store: DeepFrozenStore(),
    })
    // const corePauseEventMock = vi.fn()
    const coreCancelEventMock = vi.fn()
    const coreStateUpdateEventMock = vi.fn()
    core.on('cancel-all', coreCancelEventMock)
    core.on('state-update', coreStateUpdateEventMock)
    core.setState({ foo: 'bar', totalProgress: 30 })

    core.cancelAll()

    expect(coreCancelEventMock).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    )
    expect(coreStateUpdateEventMock.mock.calls.length).toEqual(2)
    expect(coreStateUpdateEventMock.mock.calls[1][1]).toEqual({
      capabilities: {
        individualCancellation: true,
        uploadProgress: true,
        resumableUploads: false,
      },
      files: {},
      currentUploads: {},
      allowNewUpload: true,
      error: null,
      foo: 'bar',
      info: [],
      meta: {},
      plugins: {},
      totalProgress: 0,
      recoveredState: null,
    })
  })

  it('should clear all uploads and files on cancelAll()', async () => {
    using core = new Core()

    core.addFile({
      source: 'vi',
      name: 'foo1.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    core.addFile({
      source: 'vi',
      name: 'foo2.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    const fileIDs = Object.keys(core.getState().files)
    // @ts-expect-error
    const id = core[Symbol.for('uppy test: createUpload')](fileIDs)

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(2)

    core.cancelAll()

    expect(core.getState().currentUploads[id]).toBeUndefined()
    expect(Object.keys(core.getState().files).length).toEqual(0)
  })

  it('should allow remove all uploads when individualCancellation is disabled', async () => {
    using core = new Core()

    const { capabilities } = core.getState()
    core.setState({
      capabilities: {
        ...capabilities,
        individualCancellation: false,
      },
    })

    core.addFile({
      source: 'vi',
      name: 'foo1.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    core.addFile({
      source: 'vi',
      name: 'foo2.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    const fileIDs = Object.keys(core.getState().files)
    // @ts-expect-error
    const id = core[Symbol.for('uppy test: createUpload')](fileIDs)

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(2)

    core.removeFiles(fileIDs)

    expect(core.getState().currentUploads[id]).toBeUndefined()
    expect(Object.keys(core.getState().files).length).toEqual(0)
  })

  it('should disallow remove one upload when individualCancellation is disabled', async () => {
    using core = new Core()

    const { capabilities } = core.getState()
    core.setState({
      capabilities: {
        ...capabilities,
        individualCancellation: false,
      },
    })

    core.addFile({
      source: 'vi',
      name: 'foo1.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    core.addFile({
      source: 'vi',
      name: 'foo2.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    const fileIDs = Object.keys(core.getState().files)
    // @ts-expect-error
    const id = core[Symbol.for('uppy test: createUpload')](fileIDs)

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(2)

    expect(() => core.removeFile(fileIDs[0])).toThrow(
      /The installed uploader plugin does not allow removing files during an upload/,
    )

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(2)
  })

  it('should allow remove one upload when individualCancellation is enabled', async () => {
    using core = new Core()

    const { capabilities } = core.getState()
    core.setState({
      capabilities: {
        ...capabilities,
        individualCancellation: true,
      },
    })

    core.addFile({
      source: 'vi',
      name: 'foo1.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    core.addFile({
      source: 'vi',
      name: 'foo2.jpg',
      type: 'image/jpeg',
      data: await fetchTestImage(),
    })

    const fileIDs = Object.keys(core.getState().files)
    // @ts-expect-error
    const id = core[Symbol.for('uppy test: createUpload')](fileIDs)

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(2)

    core.removeFile(fileIDs[0])

    expect(core.getState().currentUploads[id]).toBeDefined()
    expect(Object.keys(core.getState().files).length).toEqual(1)
  })

  it('should alias Symbol.dispose to destroy', () => {
    using core = new Core()
    expect(core[Symbol.dispose]).toBe(core.destroy)
  })

  it('should close, reset and uninstall when the instance id', () => {
    // use DeepFrozenStore in some tests to make sure we are not mutating things
    const core = new Core({
      store: DeepFrozenStore(),
    })
    core.use(AcquirerPlugin1)

    const coreCancelEventMock = vi.fn()
    const coreStateUpdateEventMock = vi.fn()
    // @ts-expect-error
    const plugin = core[Symbol.for('uppy test: getPlugins')]('acquirer')[0]

    core.on('cancel-all', coreCancelEventMock)
    core.on('state-update', coreStateUpdateEventMock)

    core.destroy()

    expect(coreCancelEventMock).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    )
    expect(coreStateUpdateEventMock.mock.calls.length).toEqual(1)
    expect(coreStateUpdateEventMock.mock.calls[0][1]).toEqual({
      capabilities: {
        individualCancellation: true,
        uploadProgress: true,
        resumableUploads: false,
      },
      files: {},
      currentUploads: {},
      allowNewUpload: true,
      error: null,
      info: [],
      meta: {},
      plugins: {},
      totalProgress: 0,
      recoveredState: null,
    })
    expect(plugin.mocks.uninstall.mock.calls.length).toEqual(1)

    const pluginIteration = vi.fn()
    core.iteratePlugins(pluginIteration)
    expect(pluginIteration.mock.calls.length).toEqual(0)
  })

  describe('upload hooks', () => {
    it('should add data returned from upload hooks to the .upload() result', async () => {
      using core = new Core()
      core.addPreProcessor((_, uploadID) => {
        core.addResultData(uploadID, { pre: 'ok' })
      })
      core.addPostProcessor((_, uploadID) => {
        core.addResultData(uploadID, { post: 'ok' })
      })
      core.addUploader((_, uploadID) => {
        core.addResultData(uploadID, { upload: 'ok' })
      })
      const result = await core.upload()

      expect.assert(result)
      expect(result.pre).toBe('ok')
      expect(result.upload).toBe('ok')
      expect(result.post).toBe('ok')
    })
  })

  describe('preprocessors', () => {
    it('should add and remove preprocessor', () => {
      using core = new Core()
      const preprocessor = () => {}
      expect(core.removePreProcessor(preprocessor)).toBe(false)
      core.addPreProcessor(preprocessor)
      expect(core.removePreProcessor(preprocessor)).toBe(true)
      expect(core.removePreProcessor(preprocessor)).toBe(false)
    })

    it('should execute all the preprocessors when uploading a file', async () => {
      using core = new Core()
      const preprocessor1 = vi.fn()
      const preprocessor2 = vi.fn()
      core.addPreProcessor(preprocessor1)
      core.addPreProcessor(preprocessor2)

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await core.upload()

      const fileId = Object.keys(core.getState().files)[0]
      expect(preprocessor1.mock.calls.length).toEqual(1)

      expect(preprocessor1.mock.calls[0][0].length).toEqual(1)
      expect(preprocessor1.mock.calls[0][0][0]).toEqual(fileId)

      expect(preprocessor2.mock.calls[0][0].length).toEqual(1)
      expect(preprocessor2.mock.calls[0][0][0]).toEqual(fileId)
    })

    it('should not pass removed file IDs to next step', async () => {
      using core = new Core()
      const uploader = vi.fn()
      core.addPreProcessor((fileIDs) => {
        core.removeFile(fileIDs[0])
      })
      core.addUploader(uploader)

      core.addFile({
        source: 'vi',
        name: 'rmd.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'kept.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await core.upload()

      expect(uploader.mock.calls.length).toEqual(1)
      expect(uploader.mock.calls[0][0].length).toEqual(1)
      expect(core.getFile(uploader.mock.calls[0][0][0]).name).toEqual(
        'kept.jpg',
      )
    })

    it('should update the file progress state when preprocess-progress event is fired', async () => {
      using core = new Core()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      const file = core.getFile(fileId)
      core.emit('preprocess-progress', file, {
        mode: 'determinate',
        message: 'something',
        value: 0,
      })
      expect(core.getFile(fileId).progress).toEqual({
        percentage: 0,
        bytesUploaded: false,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: null,
        preprocess: { mode: 'determinate', message: 'something', value: 0 },
      })
    })

    it('should update the file progress state when preprocess-complete event is fired', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileID = Object.keys(core.getState().files)[0]
      const file = core.getFile(fileID)
      core.emit('preprocess-complete', file, {
        mode: 'determinate',
        message: 'something',
        value: 0,
      })
      expect(core.getFile(fileID).progress).toEqual({
        percentage: 0,
        bytesUploaded: false,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: null,
      })
    })
  })

  describe('postprocessors', () => {
    it('should add and remove postprocessor', () => {
      using core = new Core()
      const postprocessor = () => {}
      expect(core.removePostProcessor(postprocessor)).toBe(false)
      core.addPostProcessor(postprocessor)
      expect(core.removePostProcessor(postprocessor)).toBe(true)
      expect(core.removePostProcessor(postprocessor)).toBe(false)
    })

    it('should execute all the postprocessors when uploading a file', async () => {
      using core = new Core()
      const postprocessor1 = vi.fn()
      const postprocessor2 = vi.fn()
      core.addPostProcessor(postprocessor1)
      core.addPostProcessor(postprocessor2)

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await core.upload()

      expect(postprocessor1.mock.calls.length).toEqual(1)
      // const lastModifiedTime = new Date()
      // const fileId = 'foojpg' + lastModifiedTime.getTime()
      const fileId = 'uppy-foo/jpg-1e-image'

      expect(postprocessor1.mock.calls[0][0].length).toEqual(1)
      expect(postprocessor1.mock.calls[0][0][0].substring(0, 17)).toEqual(
        fileId.substring(0, 17),
      )

      expect(postprocessor2.mock.calls[0][0].length).toEqual(1)
      expect(postprocessor2.mock.calls[0][0][0].substring(0, 17)).toEqual(
        fileId.substring(0, 17),
      )
    })

    it('should update the file progress state when postprocess-progress event is fired', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      const file = core.getFile(fileId)
      core.emit('postprocess-progress', file, {
        mode: 'determinate',
        message: 'something',
        value: 0,
      })
      expect(core.getFile(fileId).progress).toEqual({
        percentage: 0,
        bytesUploaded: false,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: null,
        postprocess: { mode: 'determinate', message: 'something', value: 0 },
      })
    })

    it('should update the file progress state when postprocess-complete event is fired', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      const file = core.getFile(fileId)
      core.emit('postprocess-complete', file, {
        mode: 'determinate',
        message: 'something',
        value: 0,
      })
      expect(core.getFile(fileId).progress).toEqual({
        percentage: 0,
        bytesUploaded: false,
        complete: true,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: null,
      })
    })
  })

  describe('uploaders', () => {
    it('should add and remove uploader', () => {
      using core = new Core()
      const uploader = () => {}
      expect(core.removeUploader(uploader)).toBe(false)
      core.addUploader(uploader)
      expect(core.removeUploader(uploader)).toBe(true)
      expect(core.removeUploader(uploader)).toBe(false)
    })
  })

  describe('adding a file', () => {
    it('should call onBeforeFileAdded if it was specified in the options when initialising the class', async () => {
      const onBeforeFileAdded = vi.fn()

      using core = new Core({
        // need to capture a snapshot of files, because files will change in the next tick, thus failing the expect below
        onBeforeFileAdded: (file, files) =>
          onBeforeFileAdded(file, { ...files }),
      })

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      expect(onBeforeFileAdded.mock.calls.length).toEqual(1)
      expect(onBeforeFileAdded.mock.calls[0][0].name).toEqual('foo.jpg')
      expect(onBeforeFileAdded.mock.calls[0][1]).toEqual({})
    })

    it('should allow uploading duplicate file if explicitly allowed in onBeforeFileAdded', async () => {
      using core = new Core({ onBeforeFileAdded: () => true })
      const sameFileBlob = await fetchTestImage()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: sameFileBlob,
      })

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: sameFileBlob,
      })
    })

    it('should keep files that onBeforeFileAdded adds via setState during addFiles', () => {
      let added = false
      using core = new Core({
        onBeforeFileAdded: () => {
          if (!added) {
            added = true
            core.addFile({
              name: 'from-hook.txt',
              type: 'text/plain',
              data: new Blob(['x']),
            })
          }
          return true
        },
      })

      core.addFiles(
        ['a.txt', 'b.txt'].map((name) => ({
          name,
          type: 'text/plain',
          data: new Blob([name]),
        })),
      )

      expect(
        core
          .getFiles()
          .map((f) => f.name)
          .sort(),
      ).toEqual(['a.txt', 'b.txt', 'from-hook.txt'])
    })

    it('should not resurrect files that onBeforeFileAdded removes', () => {
      using core = new Core({
        restrictions: { maxNumberOfFiles: 1 },
        onBeforeFileAdded: () => {
          for (const file of core.getFiles()) core.removeFile(file.id)
          return true
        },
      })

      core.addFile({
        name: 'old.jpg',
        type: 'image/jpeg',
        data: new Blob(['old']),
      })
      core.addFile({
        name: 'new.jpg',
        type: 'image/jpeg',
        data: new Blob(['new']),
      })

      expect(core.getFiles().map((f) => f.name)).toEqual(['new.jpg'])
    })

    it('should not resurrect files that onBeforeFileAdded removes before throwing', () => {
      using core = new Core({
        onBeforeFileAdded: (file) => {
          if (file.name === 'b.jpg') {
            for (const f of core.getFiles()) core.removeFile(f.id)
            throw new RestrictionError('no b')
          }
          return true
        },
      })

      core.addFile({
        name: 'old.jpg',
        type: 'image/jpeg',
        data: new Blob(['old']),
      })
      core.addFiles([
        { name: 'a.jpg', type: 'image/jpeg', data: new Blob(['a']) },
        { name: 'b.jpg', type: 'image/jpeg', data: new Blob(['b']) },
      ])

      expect(core.getFiles().map((f) => f.name)).toEqual(['a.jpg'])
    })

    it('should add many files in linear time', () => {
      using core = new Core()
      const files = Array.from({ length: 20000 }, (_, i) => ({
        name: `file-${i}.txt`,
        type: 'text/plain',
        data: new Blob(['x']),
      }))

      const start = performance.now()
      core.addFiles(files)
      // ~0.15s with the linear loop, ~20s when it was quadratic
      expect(performance.now() - start).toBeLessThan(3000)
      expect(core.getFiles()).toHaveLength(20000)
    })

    it('should add a file', async () => {
      const fileData = await fetchTestImage()
      const fileAddedEventMock = vi.fn()
      using core = new Core()
      core.on('file-added', fileAddedEventMock)

      const fileId = core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: fileData,
      })
      const newFile = {
        extension: 'jpg',
        id: fileId,
        isRemote: false,
        meta: { name: 'foo.jpg', type: 'image/jpeg' },
        name: 'foo.jpg',
        preview: undefined,
        data: fileData,
        isGhost: false,
        progress: {
          bytesTotal: 17175,
          bytesUploaded: false,
          percentage: 0,
          uploadComplete: false,
          uploadStarted: null,
        },
        remote: undefined,
        size: 17175,
        source: 'vi',
        type: 'image/jpeg',
      }
      expect(core.getFile(fileId)).toEqual(newFile)
      expect(fileAddedEventMock.mock.calls[0][0]).toEqual(newFile)
    })

    it('should add a file from a File object', async () => {
      const fileData = await fetchTestImage()
      using core = new Core()

      const fileId = core.addFile(fileData)
      expect(core.getFile(fileId).id).toEqual(fileId)
    })

    it('should not allow a file that does not meet the restrictions', async () => {
      using core = new Core({
        restrictions: {
          allowedFileTypes: ['image/gif', 'video/webm'],
        },
      })

      const data = await fetchTestImage()
      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data,
        })
      }).toThrow('You can only upload: image/gif, video/webm')

      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo.webm',
          type: 'video/webm; codecs="vp8, opus"',
          // @ts-expect-error
          data: new File([sampleImage], {
            type: 'video/webm; codecs="vp8, opus"',
          }),
        })
      }).not.toThrow()
    })

    it('should not allow a dupicate file, a file with the same id', async () => {
      using core = new Core()
      const sameFileBlob = await fetchTestImage()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: sameFileBlob,
      })
      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: sameFileBlob,
          meta: {
            notARelativePath: 'folder/a',
          },
        })
      }).toThrow("Cannot add the duplicate file 'foo.jpg', it already exists")
      expect(core.getFiles().length).toEqual(1)
    })

    it('should allow a duplicate file if its relativePath is different, thus the id is different', async () => {
      using core = new Core()
      // The same File instance for both: `generateFileID` folds in
      // `data.lastModified`, and every `new File()` stamps `Date.now()`, so two
      // separate images would get different ids no matter what `relativePath`
      // does.
      const sameFileBlob = await fetchTestImage()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: sameFileBlob,
      })
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: sameFileBlob,
        meta: {
          relativePath: 'folder/a',
        },
      })
      expect(core.getFiles().length).toEqual(2)
    })

    it('should not allow a file if onBeforeFileAdded returned false', async () => {
      using core = new Core({
        onBeforeFileAdded: (file) => {
          if (file.source === 'vi') {
            return false
          }
          return undefined
        },
      })
      const data = await fetchTestImage()
      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data,
        })
      }).toThrow(
        'Cannot add the file because onBeforeFileAdded returned false.',
      )
      expect(core.getFiles().length).toEqual(0)
    })

    describe('with allowMultipleUploadBatches: false', () => {
      it('allows no new files after upload', async () => {
        using core = new Core({ allowMultipleUploadBatches: false })
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        await core.upload()

        const data = await fetchTestImage()
        expect(() => {
          core.addFile({
            source: 'vi',
            name: '123.foo',
            type: 'image/jpeg',
            data,
          })
        }).toThrow(/Cannot add more files/)
      })

      it('allows no new files after upload with legacy allowMultipleUploads option', async () => {
        using core = new Core({ allowMultipleUploads: false })
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        await core.upload()

        const data = await fetchTestImage()
        expect(() => {
          core.addFile({
            source: 'vi',
            name: '123.foo',
            type: 'image/jpeg',
            data,
          })
        }).toThrow(/Cannot add more files/)
      })

      it('does not allow new files after the removeFile() if some file is still present', async () => {
        using core = new Core({ allowMultipleUploadBatches: false })

        // adding 2 files
        const fileId1 = core.addFile({
          source: 'vi',
          name: '1.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.addFile({
          source: 'vi',
          name: '2.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        // removing 1 file
        core.removeFile(fileId1)

        await expect(core.upload()).resolves.toBeDefined()
      })

      it('allows new files after the last removeFile()', async () => {
        using core = new Core({ allowMultipleUploadBatches: false })

        // adding 2 files
        const fileId1 = core.addFile({
          source: 'vi',
          name: '1.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        const fileId2 = core.addFile({
          source: 'vi',
          name: '2.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        // removing 2 files
        core.removeFile(fileId1)
        core.removeFile(fileId2)

        await expect(core.upload()).resolves.toBeDefined()
      })
    })

    it('does not dedupe different files', async () => {
      using core = new Core()
      const response = await fetch(sampleImage)
      expect(response.ok).toBe(true)
      const data = await response.blob()
      // @ts-expect-error
      data.lastModified = 1562770350937

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data,
      })
      core.addFile({
        source: 'vi',
        name: 'foo푸.jpg',
        type: 'image/jpeg',
        data,
      })

      expect(core.getFiles()).toHaveLength(2)
      expect(
        core.getFile('uppy-foo/jpg-1e-image/jpeg-17175-1562770350937'),
      ).toBeDefined()
      expect(
        core.getFile('uppy-foo//jpg-1l3o-1e-image/jpeg-17175-1562770350937'),
      ).toBeDefined()
    })

    describe("restrictions.whenFull: 'replace'", () => {
      const file = (name: string, type = 'image/jpeg', bytes = 1) => ({
        name,
        type,
        data: new Blob(['x'.repeat(bytes)]),
      })
      const names = (core: Core) => core.getFiles().map((f) => f.name)
      const catchError = (fn: () => unknown): any => {
        try {
          fn()
        } catch (err) {
          return err
        }
        return undefined
      }
      const upload = (fileIDs: string[]) => ({ fileIDs, step: 0, result: {} })
      const withoutIndividualCancellation = (core: Core) =>
        core.setState({
          capabilities: {
            ...core.getState().capabilities,
            individualCancellation: false,
          },
        })
      const replaceOne = { maxNumberOfFiles: 1, whenFull: 'replace' as const }

      it('is off by default', () => {
        using core = new Core()
        expect(core.opts.restrictions.whenFull).toBe('reject')
      })

      it('leaves the uploads alone when adding files replaces none', () => {
        for (const restrictions of [{}, replaceOne]) {
          using core = new Core({ restrictions })
          // an upload started with no files, still in a preprocessing step
          core.setState({ currentUploads: { u1: upload([]) } })
          const { currentUploads } = core.getState()

          core.addFile(file('a.jpg'))

          expect(core.getState().currentUploads).toBe(currentUploads)
        }
      })

      it('lets UI know whether a file can be added', () => {
        using reject = new Core({ restrictions: { maxNumberOfFiles: 1 } })
        expect(reject.canAddFiles()).toBe(true)
        reject.addFile(file('a.jpg'))
        expect(reject.canAddFiles()).toBe(false)

        using replace = new Core({ restrictions: replaceOne })
        replace.addFile(file('a.jpg'))
        expect(replace.canAddFiles()).toBe(true)
        replace.setState({ allowNewUpload: false })
        expect(replace.canAddFiles()).toBe(false)
      })

      it('replaces the current file with a newly added one', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('old.jpg'))
        const order: string[] = []
        core.on('file-removed', (f) => order.push(`removed ${f.name}`))
        core.on('file-added', (f) => order.push(`added ${f.name}`))

        core.addFile(file('new.jpg'))

        expect(names(core)).toEqual(['new.jpg'])
        expect(order).toEqual(['removed old.jpg', 'added new.jpg'])
      })

      it('keeps the current file when the new one fails a restriction', () => {
        using core = new Core({
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        core.addFile(file('old.jpg'))
        const fileRemoved = vi.fn()
        const restrictionFailed = vi.fn()
        core.on('file-removed', fileRemoved)
        core.on('restriction-failed', restrictionFailed)

        const error = catchError(() =>
          core.addFile(file('doc.pdf', 'application/pdf')),
        )
        expect(error?.isRestriction).toBe(true)
        expect(names(core)).toEqual(['old.jpg'])

        core.addFiles([file('doc.pdf', 'application/pdf')])
        expect(names(core)).toEqual(['old.jpg'])
        expect(restrictionFailed).toHaveBeenCalledTimes(2)
        expect(fileRemoved).not.toHaveBeenCalled()
      })

      it('keeps the current file when onBeforeFileAdded refuses the new one', () => {
        using core = new Core({
          restrictions: replaceOne,
          onBeforeFileAdded: (f) => f.name !== 'no.jpg',
        })
        core.addFile(file('old.jpg'))

        const error = catchError(() => core.addFile(file('no.jpg')))

        expect(error?.isRestriction).toBe(true)
        expect(names(core)).toEqual(['old.jpg'])
      })

      it('rejects several files added at once', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('a.jpg'))
        const fileRemoved = vi.fn()
        const restrictionFailed = vi.fn()
        core.on('file-removed', fileRemoved)
        core.on('restriction-failed', restrictionFailed)

        core.addFiles([file('b.jpg'), file('c.jpg')])

        expect(names(core)).toEqual(['a.jpg'])
        expect(restrictionFailed).toHaveBeenCalledTimes(1)
        expect(restrictionFailed.mock.calls[0][1].message).toBe(
          core.i18n('youCanOnlyUploadX', { smart_count: 1 }),
        )
        expect(fileRemoved).not.toHaveBeenCalled()
      })

      it('refuses the current file picked again as a duplicate, and keeps it', () => {
        using core = new Core({ restrictions: replaceOne })
        const photo = file('me.jpg')
        const id = core.addFile(photo)
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        expect(() => core.addFile(photo)).toThrow(
          core.i18n('noDuplicates', { fileName: 'me.jpg' }),
        )
        expect(core.getFile(id).data).toBe(photo.data)
        expect(fileRemoved).not.toHaveBeenCalled()
      })

      it('replaces a file that failed to upload when it is picked again', () => {
        using core = new Core({ restrictions: replaceOne })
        const photo = file('me.jpg')
        const id = core.addFile(photo)
        core.setFileState(id, { error: 'failed' })
        core.setState({ error: 'failed' })
        const order: string[] = []
        core.on('file-removed', (f) => order.push(`removed ${f.error}`))
        core.on('file-added', (f) => order.push(`added ${f.error}`))

        // the second one is a duplicate again: the failed file is gone
        core.addFiles([photo, photo])

        expect(names(core)).toEqual(['me.jpg'])
        expect(core.getFile(id).error).toBeUndefined()
        expect(core.getState().error).toBeNull()
        expect(order).toEqual(['removed failed', 'added undefined'])
      })

      it('uploads a failed file that is picked again', async () => {
        using core = new Core({ autoProceed: true, restrictions: replaceOne })
        let fails = true
        core.addUploader(([id]) => {
          const uploaded = core.getFile(id)
          if (fails) core.emit('upload-error', uploaded, new Error('offline'))
          else core.emit('upload-success', uploaded, { status: 200 })
          return Promise.resolve()
        })
        const complete = () =>
          new Promise<{ successful?: unknown[]; failed?: unknown[] }>(
            (resolve) => core.once('complete', resolve),
          )
        const photo = file('me.jpg')

        let done = complete()
        core.addFile(photo)
        expect((await done).failed).toHaveLength(1)

        fails = false
        done = complete()
        core.addFile(photo)
        const result = await done
        expect(result.successful).toHaveLength(1)
        expect(result.failed).toHaveLength(0)
      })

      it('replaces only the failed file that is picked again under a larger limit', () => {
        using core = new Core({
          restrictions: { maxNumberOfFiles: 2, whenFull: 'replace' },
        })
        core.addFile(file('a.jpg'))
        const failed = file('b.jpg')
        core.setFileState(core.addFile(failed), { error: 'failed' })

        core.addFile(failed)

        expect(names(core)).toEqual(['a.jpg', 'b.jpg'])
        expect(core.getFiles().map((f) => f.error)).toEqual([
          undefined,
          undefined,
        ])
      })

      it('needs maxNumberOfFiles', () => {
        const message = 'needs `restrictions.maxNumberOfFiles`'
        expect(
          () => new Core({ restrictions: { whenFull: 'replace' } }),
        ).toThrow(message)

        using core = new Core({ restrictions: replaceOne })
        expect(() =>
          core.setOptions({ restrictions: { maxNumberOfFiles: null } }),
        ).toThrow(message)
        expect(core.opts.restrictions.maxNumberOfFiles).toBe(1)
      })

      it('replaces the current file when onBeforeFileAdded allows it to be overwritten', () => {
        using core = new Core({
          restrictions: replaceOne,
          onBeforeFileAdded: () => true,
        })
        const photo = file('me.jpg')
        const id = core.addFile(photo)
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)
        const again = new Blob(['y'])

        core.addFile({ ...photo, data: again })

        expect(names(core)).toEqual(['me.jpg'])
        expect(core.getFile(id).data).toBe(again)
        expect(fileRemoved).toHaveBeenCalledTimes(1)
        expect(fileRemoved.mock.calls[0][0].data).toBe(photo.data)
      })

      it('can be turned on and off later', () => {
        using core = new Core({ restrictions: { maxNumberOfFiles: 1 } })
        core.addFile(file('a.jpg'))
        expect(() => core.addFile(file('b.jpg'))).toThrow(
          core.i18n('youCanOnlyUploadX', { smart_count: 1 }),
        )

        core.setOptions({ restrictions: { whenFull: 'replace' } })
        core.addFile(file('b.jpg'))
        expect(names(core)).toEqual(['b.jpg'])

        core.setOptions({ restrictions: { whenFull: 'reject' } })
        expect(() => core.addFile(file('c.jpg'))).toThrow(
          core.i18n('youCanOnlyUploadX', { smart_count: 1 }),
        )
      })

      it('replaces the oldest files to make room under a larger limit', () => {
        using core = new Core({
          restrictions: { maxNumberOfFiles: 3, whenFull: 'replace' },
        })
        core.addFiles([file('a.jpg'), file('b.jpg'), file('c.jpg')])
        const removed: string[] = []
        core.on('file-removed', (f) => removed.push(f.name!))

        core.addFile(file('d.jpg'))
        expect(names(core)).toEqual(['b.jpg', 'c.jpg', 'd.jpg'])

        core.addFiles([file('e.jpg'), file('f.jpg')])
        expect(names(core)).toEqual(['d.jpg', 'e.jpg', 'f.jpg'])
        expect(removed).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
      })

      it('refuses more new files at once than the limit, and replaces nothing', () => {
        using core = new Core({
          restrictions: { maxNumberOfFiles: 2, whenFull: 'replace' },
        })
        core.addFiles([file('a.jpg'), file('b.jpg')])

        core.addFiles([file('c.jpg'), file('d.jpg'), file('e.jpg')])

        expect(names(core)).toEqual(['a.jpg', 'b.jpg'])
      })

      it('refuses the current file in a batch, and replaces it with the other one', () => {
        using core = new Core({ restrictions: replaceOne })
        const photo = file('old.jpg')
        core.addFile(photo)
        const restrictionFailed = vi.fn()
        core.on('restriction-failed', restrictionFailed)

        core.addFiles([photo, file('new.jpg')])

        expect(names(core)).toEqual(['new.jpg'])
        expect(restrictionFailed).toHaveBeenCalledTimes(1)
      })

      it('counts a file that appears twice in one batch once', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('old.jpg'))
        const fileRemoved = vi.fn()
        const fileAdded = vi.fn()
        const filesAdded = vi.fn()
        core.on('file-removed', fileRemoved)
        core.on('file-added', fileAdded)
        core.on('files-added', filesAdded)
        const photo = file('new.jpg')

        core.addFiles([photo, photo])

        expect(names(core)).toEqual(['new.jpg'])
        expect(fileRemoved).toHaveBeenCalledTimes(1)
        // only the file that ends up in state is announced
        expect(fileAdded).toHaveBeenCalledTimes(1)
        expect(filesAdded.mock.calls[0][0]).toHaveLength(1)
      })

      it('does not overwrite the same file while it is uploading', () => {
        using core = new Core({ restrictions: replaceOne })
        const first = new Blob(['A'])
        const photo = { name: 'me.jpg', type: 'image/jpeg', data: first }
        const id = core.addFile(photo)
        core.setState({ currentUploads: { u1: upload([id]) } })

        const error = catchError(() =>
          core.addFile({ ...photo, data: new Blob(['B']) }),
        )

        expect(error?.isRestriction).toBe(true)
        expect(error?.message).toBe(
          core.i18n('noDuplicates', { fileName: 'me.jpg' }),
        )
        // the bytes being uploaded are still the ones in state
        expect(core.getFile(id).data).toBe(first)
      })

      it('removes the replaced file from its running upload', () => {
        using core = new Core({ restrictions: replaceOne })
        const oldId = core.addFile(file('old.jpg'))
        core.setState({ currentUploads: { u1: upload([oldId]) } })
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        core.addFile(file('new.jpg'))

        expect(core.getState().currentUploads).not.toHaveProperty('u1')
        expect(fileRemoved).toHaveBeenCalledTimes(1)
        expect(fileRemoved.mock.calls[0][0].name).toBe('old.jpg')
      })

      it('rejects the new file while the current one is in an upload that cannot cancel single files', () => {
        using core = new Core({ restrictions: replaceOne })
        const oldId = core.addFile(file('old.jpg'))
        core.setState({ currentUploads: { u1: upload([oldId]) } })
        withoutIndividualCancellation(core)
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        const error = catchError(() => core.addFile(file('new.jpg')))

        expect(error?.isRestriction).toBe(true)
        expect(error?.message).toBe(core.i18n('noMoreFilesAllowed'))
        expect(names(core)).toEqual(['old.jpg'])
        expect(core.getState().currentUploads.u1.fileIDs).toEqual([oldId])
        expect(fileRemoved).not.toHaveBeenCalled()

        // UI and provider views are told the same before the file is added
        const newFile = { ...file('new.jpg'), extension: 'jpg', size: 1 }
        expect(core.canAddFiles()).toBe(false)
        expect(core.validateRestrictions(newFile)?.message).toBe(
          core.i18n('noMoreFilesAllowed'),
        )
        expect(core.validateAggregateRestrictions([newFile])).toBe(
          core.i18n('noMoreFilesAllowed'),
        )
      })

      it('does not count or replace ghost files', () => {
        using core = new Core({ restrictions: replaceOne })
        const ghostId = core.addFile(file('ghost.jpg'))
        core.setFileState(ghostId, { isGhost: true })
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        core.addFile(file('a.jpg'))
        expect(names(core).sort()).toEqual(['a.jpg', 'ghost.jpg'])
        expect(fileRemoved).not.toHaveBeenCalled()

        core.addFile(file('b.jpg'))
        expect(names(core).sort()).toEqual(['b.jpg', 'ghost.jpg'])
        expect(fileRemoved).toHaveBeenCalledTimes(1)
        expect(fileRemoved.mock.calls[0][0].name).toBe('a.jpg')
      })

      it('restores a ghost file that is picked again, also with a custom onBeforeFileAdded', () => {
        using core = new Core({
          restrictions: replaceOne,
          onBeforeFileAdded: (f, files) => !Object.hasOwn(files, f.id),
        })
        const photo = file('me.jpg')
        const id = core.addFile(photo)
        core.setFileState(id, { isGhost: true })
        const fileRemoved = vi.fn()
        const restrictionFailed = vi.fn()
        core.on('file-removed', fileRemoved)
        core.on('restriction-failed', restrictionFailed)

        expect(core.addFile(photo)).toBe(id)

        expect(core.getFiles()).toHaveLength(1)
        expect(core.getFile(id).isGhost).toBe(false)
        expect(fileRemoved).not.toHaveBeenCalled()
        expect(restrictionFailed).not.toHaveBeenCalled()
      })

      it('checks maxTotalFileSize against the new file alone', () => {
        using core = new Core({
          restrictions: { ...replaceOne, maxTotalFileSize: 10 },
        })
        core.addFile(file('a.jpg', 'image/jpeg', 8))

        core.addFile(file('b.jpg', 'image/jpeg', 8))
        expect(names(core)).toEqual(['b.jpg'])

        const error = catchError(() =>
          core.addFile(file('c.jpg', 'image/jpeg', 12)),
        )
        expect(error?.isRestriction).toBe(true)
        expect(names(core)).toEqual(['b.jpg'])
      })

      it('replaces in one state update', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('old.jpg'))
        const transitions: string[][] = []
        core.on('state-update', (_prev, next, patch) => {
          if (patch?.files) {
            transitions.push(Object.values(next.files).map((f) => f.name))
          }
        })

        core.addFile(file('new.jpg'))

        // one step from [old] to [new]: never empty, never both
        expect(transitions).toEqual([['new.jpg']])
      })

      it('clears error and recoveredState with the file they belonged to', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('old.jpg'))
        core.setState({
          error: 'boom',
          recoveredState: { files: {}, currentUploads: {} },
        })

        core.addFile(file('new.jpg'))

        expect(core.getState().error).toBeNull()
        expect(core.getState().recoveredState).toBeNull()
      })

      it('does not reset error or recoveredState when there is nothing to replace', () => {
        using core = new Core({
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        const recoveredState = { files: {}, currentUploads: {} }
        core.setState({ error: 'boom', recoveredState })

        core.addFiles([file('a.jpg')])

        expect(names(core)).toEqual(['a.jpg'])
        expect(core.getState().error).toBe('boom')
        expect(core.getState().recoveredState).toBe(recoveredState)
      })

      it('does not touch the state when every new file is refused', () => {
        using core = new Core({
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        core.addFile(file('old.jpg'))
        const recoveredState = { files: {}, currentUploads: {} }
        core.setState({ error: 'boom', recoveredState })
        const stateUpdate = vi.fn()
        core.on('state-update', stateUpdate)

        core.addFiles([file('notes.txt', 'text/plain')])

        expect(names(core)).toEqual(['old.jpg'])
        expect(core.getState().error).toBe('boom')
        expect(core.getState().recoveredState).toBe(recoveredState)
        // only the restriction error's info message changes the state
        for (const [, , patch] of stateUpdate.mock.calls) {
          expect(Object.keys(patch)).toEqual(['info'])
        }
      })

      it('keeps an upload lock that a hook took while the file was being added', () => {
        using core = new Core({
          restrictions: replaceOne,
          onBeforeFileAdded: (f) => {
            if (f.name === 'new.jpg') core.setState({ allowNewUpload: false })
            return true
          },
        })
        core.addFile(file('old.jpg'))

        core.addFile(file('new.jpg'))

        expect(names(core)).toEqual(['new.jpg'])
        expect(core.getState().allowNewUpload).toBe(false)
      })

      it('removes nothing when onBeforeFileAdded throws', () => {
        using core = new Core({
          restrictions: replaceOne,
          onBeforeFileAdded: () => {
            throw new Error('nope')
          },
        })
        core.setOptions({ onBeforeFileAdded: () => true })
        core.addFile(file('old.jpg'))
        core.setOptions({
          onBeforeFileAdded: () => {
            throw new Error('nope')
          },
        })
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        expect(() => core.addFiles([file('new.jpg')])).toThrow()

        expect(names(core)).toEqual(['old.jpg'])
        expect(fileRemoved).not.toHaveBeenCalled()
      })

      it('validators agree that a new file will replace the current one', () => {
        using core = new Core({ restrictions: replaceOne })
        core.addFile(file('old.jpg'))
        const probe = { type: 'image/jpeg', extension: 'jpg', size: 1 }

        expect(core.validateAggregateRestrictions([probe])).toBeNull()
        expect(core.validateRestrictions(probe)).toBeNull()
        expect(core.validateAggregateRestrictions([probe, probe])).toBe(
          core.i18n('youCanOnlyUploadX', { smart_count: 1 }),
        )
        // nothing selected yet, for example a remote folder that is not listed
        expect(core.validateAggregateRestrictions([])).toBeNull()
      })

      it('replaces every file when turned on with several already added', () => {
        using core = new Core({
          restrictions: { allowedFileTypes: ['image/*'] },
        })
        core.addFiles([file('a.jpg'), file('b.jpg'), file('c.jpg')])
        core.setOptions({ restrictions: replaceOne })
        const fileRemoved = vi.fn()
        core.on('file-removed', fileRemoved)

        core.addFiles([file('doc.pdf', 'application/pdf')])
        expect(names(core)).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
        expect(fileRemoved).not.toHaveBeenCalled()

        core.addFile(file('d.jpg'))
        expect(names(core)).toEqual(['d.jpg'])
        expect(fileRemoved).toHaveBeenCalledTimes(3)
      })

      it('reports a rejected file after the accepted one has replaced the current file', () => {
        using core = new Core({
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        core.addFile(file('old.jpg'))
        const order: string[] = []
        core.on('file-removed', (f) => order.push(`removed ${f.name}`))
        core.on('file-added', (f) => order.push(`added ${f.name}`))
        core.on('files-added', (files) =>
          order.push(`batch of ${files.length}`),
        )
        core.on('restriction-failed', () =>
          order.push(`rejected, files: ${names(core).join(',')}`),
        )

        core.addFiles([file('new.jpg'), file('doc.pdf', 'application/pdf')])

        expect(order).toEqual([
          'removed old.jpg',
          'added new.jpg',
          'batch of 1',
          'rejected, files: new.jpg',
        ])
      })

      it('reports rejections before the batch event when nothing is replaced', () => {
        using core = new Core({
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        const order: string[] = []
        core.on('restriction-failed', () => order.push('rejected'))
        core.on('files-added', () => order.push('files-added'))

        core.addFiles([file('doc.pdf', 'application/pdf')])

        expect(order).toEqual(['rejected', 'files-added'])
      })

      it('lets a restriction-failed listener turn auto-proceed off', async () => {
        const nextTick = () => new Promise((resolve) => setTimeout(resolve, 30))
        const uploader = vi.fn(() => Promise.resolve())
        using core = new Core({
          autoProceed: true,
          restrictions: { ...replaceOne, allowedFileTypes: ['image/*'] },
        })
        core.addUploader(uploader)
        core.addFile(file('old.jpg'))
        await nextTick()
        uploader.mockClear()
        core.on('restriction-failed', () =>
          core.setOptions({ autoProceed: false }),
        )

        core.addFiles([file('new.jpg'), file('doc.pdf', 'application/pdf')])
        await nextTick()

        expect(names(core)).toEqual(['new.jpg'])
        expect(uploader).not.toHaveBeenCalled()
      })
    })

    describe('adding files: events', () => {
      const file = (name: string, type = 'image/jpeg') => ({
        name,
        type,
        data: new Blob(['x']),
      })
      const names = (core: Core) => core.getFiles().map((f) => f.name)

      it('still refuses a second file at a limit of one', () => {
        using core = new Core({ restrictions: { maxNumberOfFiles: 1 } })
        core.addFile(file('old.jpg'))

        expect(() => core.addFile(file('new.jpg'))).toThrow(
          core.i18n('youCanOnlyUploadX', { smart_count: 1 }),
        )
        expect(names(core)).toEqual(['old.jpg'])
      })

      it('still refuses the same file added twice', () => {
        using core = new Core()
        const photo = file('me.jpg')
        core.addFile(photo)

        expect(() => core.addFile(photo)).toThrow(
          core.i18n('noDuplicates', { fileName: 'me.jpg' }),
        )
      })

      it('reports refused files before adding the others', () => {
        using core = new Core({
          restrictions: { allowedFileTypes: ['image/*'] },
        })
        const order: string[] = []
        core.on('restriction-failed', () => order.push('rejected'))
        core.on('file-added', () => order.push('file-added'))
        core.on('files-added', (files) =>
          order.push(`batch of ${files.length}`),
        )

        core.addFiles([file('new.jpg'), file('doc.pdf', 'application/pdf')])
        core.addFiles([file('doc.pdf', 'application/pdf')])

        expect(order).toEqual([
          'rejected',
          'file-added',
          'batch of 1',
          'rejected',
          'batch of 0',
        ])
      })

      it('does not overwrite a file while it is uploading, also when onBeforeFileAdded allows it', () => {
        for (const restrictions of [
          {},
          { maxNumberOfFiles: 1 },
          { maxNumberOfFiles: 1, whenFull: 'replace' as const },
        ]) {
          using core = new Core({ restrictions, onBeforeFileAdded: () => true })
          const photo = file('me.jpg')
          const id = core.addFile(photo)
          const again = { ...photo, data: new Blob(['y']) }
          const upload = { fileIDs: [id], step: 0, result: {} }
          core.setState({ currentUploads: { u1: upload } })

          expect(() => core.addFile(again)).toThrow(
            core.i18n('noDuplicates', { fileName: 'me.jpg' }),
          )
          expect(core.getFile(id).data).toBe(photo.data)

          core.setState({ currentUploads: {} })
          core.addFile(again)
          expect(core.getFile(id).data).toBe(again.data)
        }
      })

      it('does not start an upload when logging the added file throws, with either whenFull', async () => {
        const nextTick = () => new Promise((resolve) => setTimeout(resolve, 30))
        for (const whenFull of ['reject', 'replace'] as const) {
          let loggerThrows = false
          const uploader = vi.fn(() => Promise.resolve())
          const core = new Core({
            autoProceed: true,
            restrictions: { maxNumberOfFiles: 1, whenFull },
            logger: {
              debug: (...args: unknown[]) => {
                if (loggerThrows && String(args[0]).includes('Added file')) {
                  throw new Error('logger failed')
                }
              },
              warn: () => {},
              error: () => {},
            },
          })
          core.addUploader(uploader)
          if (whenFull === 'replace') {
            // so that the add under test replaces a file
            core.addFile(file('old.jpg'))
            await nextTick()
            uploader.mockClear()
          }
          loggerThrows = true

          expect(() => core.addFile(file('a.jpg'))).toThrow('logger failed')
          await nextTick()

          expect(uploader).not.toHaveBeenCalled()
          core.destroy()
        }
      })
    })
  })

  describe('uploading a file', () => {
    it('should return a { successful, failed } pair containing file objects', async () => {
      using core = new Core()
      core.addUploader(() => Promise.resolve())

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await expect(core.upload()).resolves.toMatchObject({
        successful: [{ name: 'foo.jpg' }, { name: 'bar.jpg' }],
        failed: [],
      })
    })

    it('should return files with errors in the { failed } key', async () => {
      // use DeepFrozenStore in some tests to make sure we are not mutating things
      using core = new Core({
        store: DeepFrozenStore(),
      })
      core.addUploader((fileIDs) => {
        for (const fileID of fileIDs) {
          const file = core.getFile(fileID)
          if (file.name != null && /bar/.test(file.name)) {
            core.emit(
              'upload-error',
              file,
              new Error('This is bar and I do not like bar'),
            )
          }
        }
      })

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await expect(core.upload()).resolves.toMatchObject({
        successful: [{ name: 'foo.jpg' }],
        failed: [
          { name: 'bar.jpg', error: 'This is bar and I do not like bar' },
        ],
      })
    })

    it('should only upload files that are not already assigned to another upload id', async () => {
      using core = new Core()
      // @ts-expect-error
      core.store.state.currentUploads = {
        upload1: {
          fileIDs: [
            'uppy-file1/jpg-1e-image/jpeg',
            'uppy-file2/jpg-1e-image/jpeg',
            'uppy-file3/jpg-1e-image/jpeg',
          ],
        },
        upload2: {
          fileIDs: [
            'uppy-file4/jpg-1e-image/jpeg',
            'uppy-file5/jpg-1e-image/jpeg',
            'uppy-file6/jpg-1e-image/jpeg',
          ],
        },
      }
      core.addUploader(() => Promise.resolve())

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: new Uint8Array(),
      })
      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: new Uint8Array(),
      })
      core.addFile({
        source: 'file3',
        name: 'file3.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: new Uint8Array(),
      })

      // uploadID is random, we don't want randomness in the snapshot
      const r = await core.upload()
      const result =
        typeof r!.uploadID === 'string' && r!.uploadID.length === 21
          ? { ...r, uploadID: 'cjd09qwxb000dlql4tp4doz8h' }
          : r

      expect(result).toMatchSnapshot()
    })

    it('should not upload if onBeforeUpload returned false', async () => {
      using core = new Core({
        onBeforeUpload: (files) => {
          for (const fileId in files) {
            if (files[fileId].name === '123.foo') {
              return false
            }
          }
          return files
        },
      })
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: '123.foo',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      return core.upload().catch((err) => {
        expect(err.message).toStrictEqual(
          'Not starting the upload because onBeforeUpload returned false',
        )
      })
    })

    it('only allows a single upload() batch when allowMultipleUploadBatches: false', async () => {
      using core = new Core({ allowMultipleUploadBatches: false })
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await expect(core.upload()).resolves.toBeDefined()
      await expect(core.upload()).rejects.toThrow(
        /Cannot create a new upload: already uploading\./,
      )
    })

    it('allows new files again with allowMultipleUploadBatches: false after cancelAll() was called', async () => {
      using core = new Core({ allowMultipleUploadBatches: false })

      core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      await expect(core.upload()).resolves.toBeDefined()

      core.cancelAll()

      core.addFile({
        source: 'vi',
        name: '123.foo',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      await expect(core.upload()).resolves.toBeDefined()
    })

    it('upload() is idempotent when called multiple times', async () => {
      const onUpload = vi.fn()
      const onRetryAll = vi.fn()
      const onUploadError = vi.fn()
      using core = new Core()
      let hasError = false

      core.addUploader((fileIDs) => {
        for (const fileID of fileIDs) {
          const file = core.getFile(fileID)
          if (!hasError) {
            core.emit('upload-error', file, new Error('foo'))
            hasError = true
          }
        }
      })
      core.on('upload', onUpload)
      core.on('retry-all', onRetryAll)
      core.on('upload-error', onUploadError)

      const firstFileID = core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      // First time 'upload' and 'upload-error' should be emitted
      await core.upload()
      expect(onRetryAll).not.toHaveBeenCalled()
      expect(onUpload).toHaveBeenCalled()
      expect(onUploadError).toHaveBeenCalled()

      // Reset counters
      onRetryAll.mockReset()
      onUpload.mockReset()
      onUploadError.mockReset()

      const secondFileID = core.addFile({
        source: 'vi',
        name: 'bar.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      const onComplete = vi.fn()
      core.on('complete', onComplete)
      // Second time two uploads should happen back-to-back.
      // First to retry the failed files, which will emit events, and the second upload
      // for the new files, which also emits events.
      const result = await core.upload()
      expect(result?.successful?.[0].id).toBe(firstFileID)
      expect(result?.successful?.[1].id).toBe(secondFileID)

      expect(onRetryAll).toBeCalledTimes(1)
      expect(onUpload).toBeCalledTimes(2)
      expect(onUploadError).toBeCalledTimes(0)
      expect(onComplete).toBeCalledTimes(1)

      const retryResult = onRetryAll.mock.calls[0][0]
      expect(retryResult.length).toBe(1)
      expect(retryResult[0].id).toBe(firstFileID)

      const completeResult = onComplete.mock.calls[0][0]
      expect(completeResult.successful?.length).toBe(2)
      expect(completeResult.failed?.length).toBe(0)
      expect(completeResult.successful?.[0].id).toBe(firstFileID)
      expect(completeResult.successful?.[1].id).toBe(secondFileID)
    })
  })

  describe('removing a file', () => {
    it('allows new uploads and clears the error even when no listed file exists', () => {
      using core = new Core()
      core.setState({
        allowNewUpload: false,
        error: 'boom',
        recoveredState: { files: {}, currentUploads: {} },
      })

      core.removeFiles(['unknown'])

      expect(core.getState().allowNewUpload).toBe(true)
      expect(core.getState().error).toBeNull()
      expect(core.getState().recoveredState).toBeNull()
    })

    it('should remove the file', async () => {
      const fileRemovedEventMock = vi.fn()

      using core = new Core()
      core.on('file-removed', fileRemovedEventMock)

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      expect(core.getFiles().length).toEqual(1)
      core.setState({
        totalProgress: 50,
      })

      const file = core.getFile(fileId)
      core.removeFile(fileId)

      expect(core.getFiles().length).toEqual(0)
      expect(fileRemovedEventMock.mock.calls[0][0]).toEqual(file)
      expect(core.getState().totalProgress).toEqual(0)
    })
  })

  describe('retries', () => {
    it('should start a new upload with failed files', async () => {
      const onUpload = vi.fn()
      const onRetryAll = vi.fn()

      using core = new Core()
      core.on('upload', onUpload)
      core.on('retry-all', onRetryAll)

      const id = core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.setFileState(id, {
        error: 'something went wrong',
      })

      await core.retryAll()
      expect(onRetryAll).toHaveBeenCalled()
      expect(onUpload).toHaveBeenCalled()
    })

    it('should not start a new upload if there are no failed files', async () => {
      const onUpload = vi.fn()

      using core = new Core()
      core.on('upload', onUpload)

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await core.retryAll()
      expect(onUpload).not.toHaveBeenCalled()
    })

    describe('with required metadata', () => {
      it('should not retry files that have missing required metadata', async () => {
        const onUpload = vi.fn()
        const onRetryAll = vi.fn()

        using core = new Core({
          restrictions: {
            requiredMetaFields: ['caption'],
          },
        })
        core.on('upload', onUpload)
        core.on('retry-all', onRetryAll)

        const fileId = core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        // Simulate an upload attempt which triggers metadata validation
        try {
          await core.upload()
        } catch (error) {
          expect(error).toBeInstanceOf(RestrictionError)
          expect(error).toHaveProperty(
            'message',
            expect.stringContaining('Missing required meta fields'),
          )
        }

        // File should now have missing metadata error after upload attempt
        const file = core.getFile(fileId)
        expect(file.missingRequiredMetaFields).toEqual(['caption'])
        expect(file.error).toContain('Missing required meta fields in foo.jpg')

        // Should not retry files with outstanding metadata issues
        await core.retryAll()
        expect(onRetryAll.mock.calls[0][0]).toEqual([])
        expect(onUpload).toHaveBeenCalledTimes(0)
      })

      it('should retry files after metadata is corrected', async () => {
        const onUpload = vi.fn()
        const onRetryAll = vi.fn()

        using core = new Core({
          restrictions: {
            requiredMetaFields: ['caption'],
          },
        })
        core.on('upload', onUpload)
        core.on('retry-all', onRetryAll)

        const fileId = core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        try {
          await core.upload()
        } catch (error) {
          expect(error).toBeInstanceOf(RestrictionError)
          expect(error).toHaveProperty(
            'message',
            expect.stringContaining('Missing required meta fields'),
          )
        }

        // Verify file has missing metadata error after upload attempt
        const file = core.getFile(fileId)
        expect(file.missingRequiredMetaFields).toEqual(['caption'])
        expect(file.error).toContain('Missing required meta fields in foo.jpg')

        // Fix the metadata
        core.setFileMeta(fileId, { caption: 'Test caption' })

        // Trigger the dashboard:file-edit-complete event to update validation state
        // @ts-expect-error
        core.emit('dashboard:file-edit-complete', core.getFile(fileId))

        const updatedFile = core.getFile(fileId)
        expect(updatedFile.missingRequiredMetaFields).toEqual([])

        // Now retry should work
        await core.retryAll()
        expect(onRetryAll.mock.calls[0][0]).toContainEqual(
          expect.objectContaining({ id: fileId }),
        )
        expect(onUpload).toHaveBeenCalledTimes(1) // Called once during retry (initial upload failed at validation)
      })

      it('should handle multiple files with mixed metadata states', async () => {
        const onUpload = vi.fn()
        const onRetryAll = vi.fn()

        using core = new Core({
          restrictions: {
            requiredMetaFields: ['caption'],
          },
        })
        core.on('upload', onUpload)
        core.on('retry-all', onRetryAll)

        // Add files with missing metadata
        const fileId1 = core.addFile({
          source: 'vi',
          name: 'file1.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.addFile({
          source: 'vi',
          name: 'file2.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        const fileId3 = core.addFile({
          source: 'vi',
          name: 'file3.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })

        try {
          await core.upload()
        } catch (error) {
          expect(error).toBeInstanceOf(RestrictionError)
          expect(error).toHaveProperty(
            'message',
            expect.stringContaining('Missing required meta fields'),
          )
        }

        // Give one file a different error (not metadata-related)
        core.setFileState(fileId3, {
          error: 'Network error',
          missingRequiredMetaFields: [],
        })

        // Fix metadata for first file only
        core.setFileMeta(fileId1, { caption: 'Fixed caption' })
        // @ts-expect-error
        core.emit('dashboard:file-edit-complete', core.getFile(fileId1))

        // Add an error to file1 so it can be retried
        core.setFileState(fileId1, {
          error: 'Upload failed',
        })

        // Retry should only include file1 and file3 (file2 still has missing metadata)
        await core.retryAll()

        const retriedFiles = onRetryAll.mock.calls[0][0]
        expect(retriedFiles).toContainEqual(
          expect.objectContaining({ id: fileId1 }),
        )
        expect(retriedFiles).toContainEqual(
          expect.objectContaining({ id: fileId3 }),
        )
        expect(onUpload).toHaveBeenCalledTimes(1)
      })
    })
    describe('retryUpload emits complete (#7003)', () => {
      async function addFailedFile(core: Core<any, any>) {
        const id = core.addFile({
          source: 'vi',
          name: 'retry.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.setFileState(id, { error: 'Upload failed' })
        return id
      }

      it('emits complete with the result of a successful retry', async () => {
        using core = new Core()
        core.addUploader((fileIDs) => {
          for (const id of fileIDs) {
            core.emit('upload-success', core.getFile(id), {
              status: 200,
              body: {},
              uploadURL: 'https://example.com',
            })
          }
          return Promise.resolve()
        })
        const id = await addFailedFile(core)
        const onComplete = vi.fn()
        core.on('complete', onComplete)

        const result = await core.retryUpload(id)

        expect(result!.successful!.map((f) => f.id)).toEqual([id])
        expect(result!.failed).toEqual([])
        expect(onComplete).toHaveBeenCalledTimes(1)
        expect(onComplete.mock.calls[0][0]).toBe(result)
      })

      it('emits complete with the file in failed when the retry fails again', async () => {
        using core = new Core()
        core.addUploader((fileIDs) => {
          for (const id of fileIDs) {
            core.emit('upload-error', core.getFile(id), new Error('again'))
          }
          return Promise.resolve()
        })
        const id = await addFailedFile(core)
        const onComplete = vi.fn()
        core.on('complete', onComplete)

        const result = await core.retryUpload(id)

        expect(result!.failed!.map((f) => f.id)).toEqual([id])
        expect(onComplete).toHaveBeenCalledTimes(1)
        expect(onComplete.mock.calls[0][0]).toBe(result)
      })

      it('rejects without emitting complete when the upload pipeline throws', async () => {
        using core = new Core()
        core.addUploader(() => Promise.reject(new Error('step failed')))
        const id = await addFailedFile(core)
        const onComplete = vi.fn()
        const onError = vi.fn()
        core.on('complete', onComplete)
        core.on('error', onError)

        await expect(core.retryUpload(id)).rejects.toThrow('step failed')
        expect(onComplete).not.toHaveBeenCalled()
        // Failed again, so a later completion does not count it as done.
        expect(core.getFile(id).error).toBe('step failed')
        // Reported like a rejected upload(), so status listeners settle.
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toMatchObject({
          message: 'step failed',
        })
      })

      it.each(['retryAll', 'upload'] as const)(
        '%s reports a retry whose pipeline throws, like retryUpload',
        async (method) => {
          using core = new Core()
          core.addUploader(() => Promise.reject(new Error('step failed')))
          const id = await addFailedFile(core)
          const onComplete = vi.fn()
          const onError = vi.fn()
          core.on('complete', onComplete)
          core.on('error', onError)

          await expect(core[method]()).rejects.toThrow('step failed')
          expect(onComplete).not.toHaveBeenCalled()
          expect(core.getFile(id).error).toBe('step failed')
          expect(onError).toHaveBeenCalledTimes(1)
          expect(onError.mock.calls[0][0]).toMatchObject({
            message: 'step failed',
          })
        },
      )

      it('does not mark a file failed that left a failing retryAll() for its own retry', async () => {
        using core = new Core()
        let failFirst!: () => void
        let calls = 0
        core.addUploader((fileIDs) => {
          calls++
          if (calls === 1) {
            return new Promise<void>((_, reject) => {
              failFirst = () => reject(new Error('step failed'))
            })
          }
          for (const id of fileIDs) {
            core.emit('upload-success', core.getFile(id), { status: 200 })
          }
          return Promise.resolve()
        })
        const a = await addFailedFile(core)
        const b = core.addFile({
          source: 'vi',
          name: 'other.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.setFileState(b, { error: 'Upload failed' })

        const all = core.retryAll()
        await vi.waitFor(() => expect(failFirst).toBeDefined())
        await core.retryUpload(a)
        expect(core.getFile(a).progress.uploadComplete).toBe(true)
        failFirst()
        await expect(all).rejects.toThrow('step failed')

        expect(core.getFile(a).error).toBeFalsy()
        expect(core.getFile(b).error).toBe('step failed')
      })

      it('emits an empty complete for a retry whose file is removed mid-upload', async () => {
        using core = new Core()
        let release = () => {}
        core.addUploader(
          () =>
            new Promise<void>((resolve) => {
              release = resolve
            }),
        )
        const id = await addFailedFile(core)
        const uploadIDs: string[] = []
        core.on('upload', (uploadID) => uploadIDs.push(uploadID))
        const onComplete = vi.fn()
        core.on('complete', onComplete)

        const retry = core.retryUpload(id)
        core.removeFile(id)
        release()

        expect(await retry).toEqual({
          successful: [],
          failed: [],
          uploadID: uploadIDs[0],
        })
        expect(onComplete).toHaveBeenCalledTimes(1)
        expect(onComplete.mock.calls[0][0]).toEqual(await retry)
      })

      it.each(['retryUpload', 'retryAll', 'upload'] as const)(
        'does not bring back a file removed as a failing %s ends',
        async (method) => {
          using core = new Core()
          core.addUploader(() => Promise.reject(new Error('step failed')))
          const id = await addFailedFile(core)
          const onError = vi.fn()
          core.on('error', onError)
          core.on('state-update', (prev, next) => {
            const ended =
              Object.keys(prev.currentUploads).length > 0 &&
              Object.keys(next.currentUploads).length === 0
            if (ended) core.removeFile(id)
          })

          await expect(core[method](id)).rejects.toThrow('step failed')
          expect(core.getFiles()).toEqual([])
          expect(onError).toHaveBeenCalledTimes(1)
        },
      )

      it('lets a listener clear() once a failing retry marks its file failed', async () => {
        using core = new Core()
        core.addUploader(() => Promise.reject(new Error('step failed')))
        const id = await addFailedFile(core)
        // clear() then throws while an upload runs.
        core.setState({
          capabilities: {
            ...core.getState().capabilities,
            individualCancellation: false,
          },
        })
        core.on('state-update', (_prev, next) => {
          if (next.files[id]?.error === 'step failed') core.clear()
        })

        await expect(core.retryUpload(id)).rejects.toThrow('step failed')
        expect(core.getFiles()).toEqual([])
        expect(core.getState().currentUploads).toEqual({})
      })

      it('does not bring back a file removed before its failing retry started', async () => {
        using core = new Core()
        core.addUploader(() => Promise.reject(new Error('step failed')))
        const id = await addFailedFile(core)
        core.on('upload-retry', () => core.removeFile(id))

        await expect(core.retryUpload(id)).rejects.toThrow('step failed')
        expect(core.getFiles()).toEqual([])
      })

      it('does not mark a file failed that was added back as a failing retry ends', async () => {
        using core = new Core()
        core.addUploader(() => Promise.reject(new Error('step failed')))
        const id = await addFailedFile(core)
        const data = core.getFile(id).data as Blob
        core.on('state-update', (prev, next) => {
          const ended =
            Object.keys(prev.currentUploads).length > 0 &&
            Object.keys(next.currentUploads).length === 0
          if (!ended) return
          core.removeFile(id)
          core.addFile({
            source: 'vi',
            name: 'retry.jpg',
            type: 'image/jpeg',
            data,
          })
        })

        await expect(core.retryUpload(id)).rejects.toThrow('step failed')
        expect(core.getFile(id).error).toBeFalsy()
      })

      it('reports nothing when a cancelled retry rejects later', async () => {
        using core = new Core()
        let fail = (_err: Error) => {}
        core.addPreProcessor(
          () =>
            new Promise<void>((_resolve, reject) => {
              fail = reject
            }),
        )
        core.addUploader(() => Promise.resolve())
        const id = await addFailedFile(core)
        const onError = vi.fn()
        core.on('error', onError)

        const retry = core.retryUpload(id)
        core.cancelAll()
        fail(new Error('step failed'))
        await expect(retry).rejects.toThrow('step failed')
        expect(onError).not.toHaveBeenCalled()
      })

      it('lets complete listeners of same-tick retries see what still runs', async () => {
        using core = new Core()
        let release = () => {}
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        core.addUploader(async (fileIDs) => {
          await gate
          for (const fileID of fileIDs) {
            core.emit('upload-success', core.getFile(fileID), {
              status: 200,
              body: {},
              uploadURL: 'https://example.com',
            })
          }
        })
        const a = await addFailedFile(core)
        const b = core.addFile({
          source: 'vi',
          name: 'retry-b.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.setFileState(b, { error: 'Upload failed' })
        const sessionDone = vi.fn()
        core.on('complete', (result) => {
          if (core.isUploadSessionComplete(result)) sessionDone()
        })

        const retries = Promise.all([core.retryUpload(a), core.retryUpload(b)])
        release()
        await retries
        expect(sessionDone).toHaveBeenCalledTimes(1)
      })

      it('reports the session complete once when upload() retries during a retryUpload()', async () => {
        using core = new Core()
        const held = new Map<string, () => void>()
        core.addUploader(async (fileIDs) => {
          core.emit('upload-start', core.getFilesByIds(fileIDs))
          await new Promise<void>((resolve) => held.set(fileIDs[0], resolve))
          for (const fileID of fileIDs) {
            core.emit('upload-success', core.getFile(fileID), {
              status: 200,
              body: {},
              uploadURL: 'https://example.com',
            })
          }
        })
        const a = await addFailedFile(core)
        const b = core.addFile({
          source: 'vi',
          name: 'retry-b.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        core.setFileState(b, { error: 'Upload failed' })
        // Like Form's submitOnSuccess.
        const submit = vi.fn()
        core.on('complete', (result) => {
          if (core.isUploadSessionComplete(result)) submit()
        })

        const retryB = core.retryUpload(b)
        // The Upload button: retries a.
        const upload = core.upload()
        // Both settle in the same tick, a first.
        held.get(a)!()
        held.get(b)!()
        await Promise.all([retryB, upload])
        expect(submit).toHaveBeenCalledTimes(1)
      })

      it('leaves the file uploaded when a superseded retry rejects later', async () => {
        using core = new Core()
        let fail = (_err: Error) => {}
        let calls = 0
        core.addUploader((fileIDs) => {
          if (calls++ === 0) {
            return new Promise<void>((_resolve, reject) => {
              fail = reject
            })
          }
          for (const fileID of fileIDs) {
            core.emit('upload-success', core.getFile(fileID), {
              status: 200,
              body: {},
              uploadURL: 'https://example.com',
            })
          }
          return Promise.resolve()
        })
        const id = await addFailedFile(core)
        const onError = vi.fn()
        core.on('error', onError)

        const first = core.retryUpload(id)
        await core.retryUpload(id)
        fail(new Error('aborted'))
        await expect(first).rejects.toThrow('aborted')

        expect(core.getFile(id).progress.uploadComplete).toBe(true)
        expect(core.getFile(id).error).toBeFalsy()
        expect(onError).not.toHaveBeenCalled()
      })

      it('still throws synchronously for an unknown file', () => {
        using core = new Core()
        const onUpload = vi.fn()
        core.on('upload', onUpload)

        expect(() => core.retryUpload('missing')).toThrow()
        expect(onUpload).not.toHaveBeenCalled()
      })
    })

    describe('isUploadSessionComplete', () => {
      it('is true for an empty upload unless it was cancelled', async () => {
        using core = new Core()
        let release = () => {}
        core.addUploader(
          () =>
            new Promise<void>((resolve) => {
              release = resolve
            }),
        )
        const answers: boolean[] = []
        core.on('complete', (result) =>
          answers.push(core.isUploadSessionComplete(result)),
        )

        let upload = core.upload()
        release()
        await upload
        upload = core.upload()
        core.cancelAll()
        release()
        await upload

        expect(answers).toEqual([true, false])
      })

      it('works outside a complete listener', async () => {
        using core = new Core()
        let release = () => {}
        core.addUploader(
          () =>
            new Promise<void>((resolve) => {
              release = resolve
            }),
        )

        let upload = core.upload()
        release()
        expect(core.isUploadSessionComplete((await upload)!)).toBe(true)
        upload = core.upload()
        core.cancelAll()
        release()
        expect(core.isUploadSessionComplete((await upload)!)).toBe(false)
      })

      it('is true for a restored upload that had no files', async () => {
        using core = new Core()
        core.setState({
          currentUploads: { restored: { fileIDs: [], step: 0, result: {} } },
        })

        const result = await core.restore('restored')
        expect(core.isUploadSessionComplete(result!)).toBe(true)
      })

      it('is false for a retryAll() that had nothing to retry', async () => {
        using core = new Core()
        core.addUploader((fileIDs) => {
          for (const id of fileIDs) {
            core.emit('upload-success', core.getFile(id), { status: 200 })
          }
          return Promise.resolve()
        })
        core.addFile({
          source: 'vi',
          name: 'a.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        expect(core.isUploadSessionComplete((await core.upload())!)).toBe(true)

        // The session already ended: nothing ran, so it doesn't end again.
        const retried = await core.retryAll()
        expect(core.isUploadSessionComplete(retried!)).toBe(false)
      })

      it('is false while files failed or still wait', async () => {
        using core = new Core()
        core.addUploader(() => Promise.resolve())
        const id = core.addFile({
          source: 'vi',
          name: 'a.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        const file = core.getFile(id)

        expect(core.isUploadSessionComplete({ successful: [file] })).toBe(true)
        expect(
          core.isUploadSessionComplete({ successful: [file], failed: [file] }),
        ).toBe(false)
        expect(core.isUploadSessionComplete({ successful: [] })).toBe(false)
        core.setFileState(id, { error: 'nope' })
        expect(core.isUploadSessionComplete({ successful: [file] })).toBe(false)
      })
    })
    describe('while the original upload is still running', () => {
      // Uploader whose files succeed or fail when the test says so.
      function controlledUploader(core: Core<any, any>) {
        const pending = new Map<
          string,
          { resolve: () => void; reject: (err: Error) => void }
        >()
        let releaseUploadStep = () => {}
        const uploadStepGate = new Promise<void>((resolve) => {
          releaseUploadStep = resolve
        })
        core.addUploader(async (fileIDs) => {
          await Promise.all(
            fileIDs.map((id) =>
              new Promise<void>((resolve, reject) => {
                pending.set(id, { resolve, reject })
              }).then(
                () =>
                  core.emit('upload-success', core.getFile(id), {
                    status: 200,
                    body: {},
                    uploadURL: 'https://example.com',
                  }),
                (err) => core.emit('upload-error', core.getFile(id), err),
              ),
            ),
          )
          if (fileIDs.length > 1) await uploadStepGate
        })
        const settle = async (id: string, err?: Error) => {
          await vi.waitFor(() => expect(pending.has(id)).toBe(true))
          const { resolve, reject } = pending.get(id)!
          pending.delete(id)
          if (err) reject(err)
          else resolve()
        }
        return { settle, releaseUploadStep }
      }

      async function addFiles(core: Core<any, any>) {
        const data = await fetchTestImage()
        return ['a.jpg', 'b.jpg'].map((name) =>
          core.addFile({ source: 'vi', name, type: 'image/jpeg', data }),
        )
      }

      it('should not report a retried file in the original upload result', async () => {
        using core = new Core()
        const { settle, releaseUploadStep } = controlledUploader(core)
        releaseUploadStep()
        const [a, b] = await addFiles(core)

        const firstUpload = core.upload()
        await settle(b, new Error('fail'))
        const retry = core.retryAll()
        await settle(a)

        const firstResult = await firstUpload
        expect(firstResult!.successful!.map((f) => f.id)).toEqual([a])
        expect(firstResult!.failed).toEqual([])

        await settle(b, new Error('fail again'))
        const retryResult = await retry
        expect(retryResult!.successful).toEqual([])
        expect(retryResult!.failed!.map((f) => f.id)).toEqual([b])
      })

      it('should move retried files out of the original upload, removing it once empty', async () => {
        using core = new Core()
        const { settle, releaseUploadStep } = controlledUploader(core)
        const [a, b] = await addFiles(core)

        const firstUpload = core.upload()
        await settle(a, new Error('fail'))
        await settle(b, new Error('fail'))
        const [firstUploadID] = Object.keys(core.getState().currentUploads)

        const completed: (string | undefined)[] = []
        core.on('complete', (result) => completed.push(result.uploadID))

        const retryA = core.retryUpload(a)
        expect(core.getState().currentUploads[firstUploadID].fileIDs).toEqual([
          b,
        ])

        const retryB = core.retryUpload(b)
        expect(core.getState().currentUploads[firstUploadID]).toBeUndefined()
        expect(
          Object.values(core.getState().currentUploads).map((u) => u.fileIDs),
        ).toEqual([[a], [b]])

        releaseUploadStep()
        const firstResult = await firstUpload
        expect(firstResult!.successful).toEqual([])
        expect(firstResult!.failed).toEqual([])

        await settle(a)
        await settle(b, new Error('fail again'))
        const [resultA, resultB] = await Promise.all([retryA, retryB])
        expect(resultA!.successful!.map((f) => f.id)).toEqual([a])
        expect(resultB!.failed!.map((f) => f.id)).toEqual([b])
        // upload() and each retry report their own completion exactly once
        expect(completed.sort()).toEqual(
          [firstUploadID, resultA!.uploadID, resultB!.uploadID].sort(),
        )
      })
    })

    describe('global error after retrying one file', () => {
      // Fails each file as often as `failsLeft` says, then succeeds. A file's
      // upload first waits for its entry in `holds`, if it has one.
      function setup(core: Core<any, any>) {
        const failsLeft = new Map<string, number>()
        const holds = new Map<string, Promise<void>>()
        core.addUploader(async (fileIDs) => {
          for (const id of fileIDs) {
            await holds.get(id)
            const left = failsLeft.get(id) ?? 0
            failsLeft.set(id, left - 1)
            if (left > 0) {
              core.emit('upload-error', core.getFile(id), new Error('network'))
            } else {
              core.emit('upload-success', core.getFile(id), {
                status: 200,
                uploadURL: 'x',
              })
            }
          }
        })
        const add = (name: string, fails: number, meta = {}) => {
          const id = core.addFile({ name, data: new Blob([name]), meta })
          failsLeft.set(id, fails)
          return id
        }
        return { add, holds }
      }

      it('keeps the error while another file still failed', async () => {
        using core = new Core()
        const { add } = setup(core)
        const b = add('b.txt', 1)
        add('c.txt', 1)
        await core.upload()

        await core.retryUpload(b)

        expect(core.getState().error).toBe('Failed to upload c.txt network')
      })

      it('clears the error once no file failed', async () => {
        using core = new Core()
        const { add } = setup(core)
        const b = add('b.txt', 1)
        const c = add('c.txt', 1)
        await core.upload()

        await core.retryUpload(b)
        await core.retryUpload(c)

        expect(core.getState().error).toBe(null)
      })

      it('does not report an error while the retry runs', async () => {
        using core = new Core()
        const { add } = setup(core)
        const b = add('b.txt', 1)
        add('c.txt', 1)
        await core.upload()

        const errors: (string | null)[] = []
        core.on('upload', () => errors.push(core.getState().error))
        await core.retryUpload(b)

        expect(errors).toEqual([null])
      })

      it('does not count a file that is missing required metadata', async () => {
        using core = new Core({
          restrictions: { requiredMetaFields: ['caption'] },
        })
        const { add } = setup(core)
        const a = add('a.txt', 2, { caption: 'a' })
        await core.upload()
        add('b.txt', 0)
        // Retries a.txt, which fails again, then stops at b.txt's missing caption.
        await expect(core.upload()).rejects.toThrow()
        const b = core.getFiles().find((file) => file.name === 'b.txt')
        expect(b?.missingRequiredMetaFields).toEqual(['caption'])

        await core.retryUpload(a)

        expect(core.getState().error).toBe(null)
      })

      it('waits for the other running uploads before reporting the error', async () => {
        using core = new Core()
        const { add, holds } = setup(core)
        const a = add('a.txt', 1)
        const b = add('b.txt', 1)
        add('c.txt', 1)
        await core.upload()

        let release!: () => void
        holds.set(
          a,
          new Promise((resolve) => {
            release = resolve
          }),
        )
        const retryA = core.retryUpload(a)
        await core.retryUpload(b)

        expect(core.getState().error).toBe(null)

        release()
        await retryA

        expect(core.getState().error).toBe('Failed to upload c.txt network')
      })
    })
  })

  describe('restoring a file', () => {
    it.skip('should restore a file')

    it.skip("should fail to restore a file if it doesn't exist")
  })

  describe('get a file', () => {
    it('should get the specified file', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      expect(core.getFile(fileId).name).toEqual('foo.jpg')

      expect(core.getFile('non existent file')).toEqual(undefined)
    })
  })

  describe('getFiles', () => {
    it('should return an empty array if there are no files', () => {
      using core = new Core()

      expect(core.getFiles()).toEqual([])
    })

    it('should return all files as an array', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'empty.dat',
        type: 'application/octet-stream',
        // @ts-expect-error
        data: new File([new Uint8Array(1000)], {
          type: 'application/octet-stream',
        }),
      })

      expect(core.getFiles()).toHaveLength(2)
      expect(
        core
          .getFiles()
          .map((file) => file.name)
          .sort(),
      ).toEqual(['empty.dat', 'foo.jpg'])
    })
  })

  describe('setOptions', () => {
    it('should change options on the fly', () => {
      using core = new Core()
      core.setOptions({
        id: 'lolUppy',
        autoProceed: true,
        allowMultipleUploadBatches: true,
      })

      expect(core.opts.id).toEqual('lolUppy')
      expect(core.opts.autoProceed).toEqual(true)
      expect(core.opts.allowMultipleUploadBatches).toEqual(true)
    })

    it('should change locale on the fly', () => {
      using core = new Core()
      expect(core.i18n('cancel')).toEqual('Cancel')

      core.setOptions({
        locale: {
          strings: {
            cancel: 'Отмена',
          },
        },
      })

      expect(core.i18n('cancel')).toEqual('Отмена')
      expect(core.i18n('logOut')).toEqual('Log out')
    })

    it('preserves plugin overrides when the global locale changes', () => {
      using core = new Core().use(AcquirerPlugin1, {
        locale: { strings: { logOut: 'Sign out' } },
      })
      const plugin = core.getPlugin('TestSelector1')!

      core.setOptions({ locale: { strings: { cancel: 'Stop' } } })
      expect(plugin.i18n('cancel')).toBe('Stop')
      expect(plugin.i18n('logOut')).toBe('Sign out')

      core.setOptions({ locale: { strings: { logOut: 'Exit' } } })
      expect(plugin.i18n('logOut')).toBe('Sign out')

      plugin.setOptions({ locale: { strings: { logOut: 'Leave' } } })
      expect(plugin.i18n('logOut')).toBe('Leave')
      expect(core.i18n('logOut')).toBe('Exit')
    })

    it('refreshes inherited plugin strings when the global strings are reset', () => {
      using core = new Core().use(AcquirerPlugin1)
      const plugin = core.getPlugin('TestSelector1')!

      core.setOptions({ locale: { strings: { cancel: 'Stop' } } })
      expect(plugin.i18n('cancel')).toBe('Stop')

      core.setOptions({ locale: { strings: {} } })
      expect(plugin.i18n('cancel')).toBe('Cancel')
    })

    it('should change meta on the fly', () => {
      using core = new Core<{ foo: string; beep: string }, any>({
        meta: { foo: 'bar', beep: '' },
      })

      expect(core.getState().meta).toMatchObject({
        foo: 'bar',
      })

      core.setOptions({
        meta: {
          beep: 'boop',
        },
      })

      expect(core.getState().meta).toMatchObject({
        foo: 'bar',
        beep: 'boop',
      })
    })

    it('should change restrictions on the fly', () => {
      const fr_FR: Locale<0 | 1> = {
        strings: {
          youCanOnlyUploadFileTypes:
            'Vous pouvez seulement téléverser: %{types}',
        },
        pluralize(n) {
          if (n <= 1) {
            return 0
          }
          return 1
        },
      }
      using core = new Core({
        restrictions: {
          allowedFileTypes: ['image/jpeg'],
          maxNumberOfFiles: 2,
        },
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo1.png',
          type: 'image/png',
          // @ts-expect-error
          data: new File([sampleImage], { type: 'image/png' }),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(RestrictionError)
        expect(err).toHaveProperty('message', 'You can only upload: image/jpeg')
      }

      core.setOptions({
        locale: fr_FR,
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo1.png',
          type: 'image/png',
          // @ts-expect-error
          data: new File([sampleImage], { type: 'image/png' }),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(RestrictionError)
        expect(err).toHaveProperty(
          'message',
          'Vous pouvez seulement téléverser: image/jpeg',
        )
      }

      core.setOptions({
        locale: fr_FR,
        restrictions: {
          allowedFileTypes: ['image/png'],
        },
      })

      expect(core.opts.restrictions.allowedFileTypes).toMatchObject([
        'image/png',
      ])

      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo1.png',
          type: 'image/png',
          // @ts-expect-error
          data: new File([sampleImage], { type: 'image/png' }),
        })
      }).not.toThrow()

      expect(core.getFiles().length).toEqual(1)
    })
  })

  describe('meta data', () => {
    it('should set meta data by calling setMeta', () => {
      // use DeepFrozenStore in some tests to make sure we are not mutating things
      using core = new Core<
        {
          foo: string
          boo: string
          foo2: string
          bur: string
        },
        any
      >({
        store: DeepFrozenStore(),
        // @ts-expect-error
        meta: { foo2: 'bar2' },
      })
      core.setMeta({ foo: 'bar', bur: 'mur' })
      core.setMeta({ boo: 'moo', bur: 'fur' })
      expect(core.getState().meta).toEqual({
        foo: 'bar',
        foo2: 'bar2',
        boo: 'moo',
        bur: 'fur',
      })
    })

    it('should update meta data for a file by calling updateMeta', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      core.setFileMeta(fileId, { foo: 'bar', bur: 'mur' })
      core.setFileMeta(fileId, { boo: 'moo', bur: 'fur' })
      expect(core.getFile(fileId).meta).toEqual({
        name: 'foo.jpg',
        type: 'image/jpeg',
        foo: 'bar',
        bur: 'fur',
        boo: 'moo',
      })
    })

    it('should merge meta data when add file', async () => {
      using core = new Core({
        meta: { foo2: 'bar2' },
      })
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        meta: {
          // @ts-expect-error
          resize: 5000,
        },
        data: await fetchTestImage(),
      })
      const fileId = Object.keys(core.getState().files)[0]
      expect(core.getFile(fileId).meta).toEqual({
        name: 'foo.jpg',
        type: 'image/jpeg',
        foo2: 'bar2',
        resize: 5000,
      })
    })
  })

  describe('progress', () => {
    it('should calculate the progress of a file upload', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const fileId = Object.keys(core.getState().files)[0]
      const file = core.getFile(fileId)

      core.emit('upload-start', [core.getFile(fileId)])

      // @ts-expect-error
      core.emit('upload-progress', file, {
        bytesUploaded: 12345,
        bytesTotal: 17175,
      })
      expect(core.getFile(fileId).progress).toEqual({
        percentage: 72,
        bytesUploaded: 12345,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: expect.any(Number),
      })

      // @ts-expect-error
      core.emit('upload-progress', file, {
        bytesUploaded: 17175,
        bytesTotal: 17175,
      })

      expect(core.getFile(fileId).progress).toEqual({
        percentage: 100,
        bytesUploaded: 17175,
        bytesTotal: 17175,
        uploadComplete: false,
        uploadStarted: expect.any(Number),
      })
    })

    it('should work with unsized files', async () => {
      using core = new Core()
      let proceedUpload: (value?: unknown) => void
      let finishUpload: (value?: unknown) => void
      const progressPromise = new Promise((resolve) => {
        proceedUpload = resolve
      })
      const finishPromise = new Promise((resolve) => {
        finishUpload = resolve
      })
      core.addUploader(async ([id]) => {
        core.emit('upload-start', [core.getFile(id)])
        await progressPromise
        // @ts-expect-error deprecated
        core.emit('upload-progress', core.getFile(id), {
          bytesTotal: 3456,
          bytesUploaded: 1234,
        })
        await finishPromise
        // @ts-expect-error deprecated
        core.emit('upload-success', core.getFile(id), { uploadURL: 'lol' })
      })

      core.addFile({
        source: 'dropbox',
        name: 'foo.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: {},
      })

      // @ts-expect-error
      core[Symbol.for('uppy test: updateTotalProgress')]()

      const uploadStartedPromise = new Promise((resolve) =>
        core.once('upload-start', resolve),
      )
      const uploadPromise = core.upload()
      await uploadStartedPromise

      expect(core.getFiles()[0].size).toBeNull()
      expect(core.getFiles()[0].progress).toMatchObject({
        bytesUploaded: 0,
        // null indicates unsized
        bytesTotal: null,
      })

      // @ts-expect-error
      proceedUpload()
      // wait for progress event
      await progressPromise

      expect(core.getFiles()[0].size).toBeNull()
      expect(core.getFiles()[0].progress).toMatchObject({
        bytesUploaded: 1234,
        bytesTotal: 3456,
        percentage: 36,
      })

      expect(core.getState().totalProgress).toBe(36)

      // @ts-expect-error
      finishUpload()
      // wait for success event
      await finishPromise

      expect(core.getFiles()[0].size).toBe(3456)
      expect(core.getFiles()[0].progress).toMatchObject({
        bytesUploaded: 3456,
        bytesTotal: 3456,
        percentage: 100,
      })

      await uploadPromise
    })

    it('should estimate progress for unsized files', () => {
      using core = new Core()

      core.once('file-added', (file) => {
        core.emit('upload-start', [file])
        // @ts-expect-error
        core.emit('upload-progress', file, {
          bytesTotal: 3456,
          bytesUploaded: 1234,
        })
      })
      core.addFile({
        source: 'dropbox',
        name: 'foo.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: {},
      })

      core.once('file-added', (file) => {
        core.emit('upload-start', [file])
        core.emit('upload-progress', file, {
          bytesTotal: null,
          // @ts-expect-error
          bytesUploaded: null,
        })
      })
      core.addFile({
        source: 'dropbox',
        name: 'bar.jpg',
        type: 'image/jpeg',
        // @ts-expect-error
        data: {},
      })

      // @ts-expect-error
      core[Symbol.for('uppy test: updateTotalProgress')]()

      // foo.jpg at 35%, bar.jpg has unknown size and will not be counted
      expect(core.getState().totalProgress).toBe(36)
    })

    it('should calculate the total progress of all file uploads', async () => {
      // use DeepFrozenStore in some tests to make sure we are not mutating things
      using core = new Core({
        store: DeepFrozenStore(),
      })

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'foo2.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const [file1, file2] = core.getFiles()
      core.setFileState(file1.id, {
        // @ts-expect-error suddenly dates??
        progress: { ...file1.progress, uploadStarted: new Date() },
      })
      core.setFileState(file2.id, {
        // @ts-expect-error suddenly dates??
        progress: { ...file2.progress, uploadStarted: new Date() },
      })

      // @ts-expect-error test does not care about missing properties
      core.emit('upload-progress', core.getFile(file1.id), {
        bytesUploaded: 12345,
        bytesTotal: 17175,
      })

      // @ts-expect-error test does not care about missing properties
      core.emit('upload-progress', core.getFile(file2.id), {
        bytesUploaded: 10201,
        bytesTotal: 17175,
      })

      // @ts-expect-error
      core[Symbol.for('uppy test: updateTotalProgress')]()

      expect(core.getState().totalProgress).toEqual(66)
    })

    it('should emit the progress', async () => {
      using core = new Core()

      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'foo2.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const [file1, file2] = core.getFiles()
      core.setFileState(file1.id, {
        // @ts-expect-error suddenly dates??
        progress: { ...file1.progress, uploadStarted: new Date() },
      })
      core.setFileState(file2.id, {
        // @ts-expect-error suddenly dates??
        progress: { ...file2.progress, uploadStarted: new Date() },
      })

      // @ts-expect-error test does not care about missing properties
      core.emit('upload-progress', core.getFile(file1.id), {
        bytesUploaded: 12345,
        bytesTotal: 17175,
      })

      // @ts-expect-error test does not care about missing properties
      core.emit('upload-progress', core.getFile(file2.id), {
        bytesUploaded: 10201,
        bytesTotal: 17175,
      })

      // @ts-expect-error
      core[Symbol.for('uppy test: updateTotalProgress')]()

      expect(core.getState().totalProgress).toEqual(66)
      expect(core.getState().allowNewUpload).toEqual(true)
      expect(core.getState().error).toEqual(null)
      expect(core.getState().recoveredState).toEqual(null)
    })
  })

  describe('clear', () => {
    it('should reset state to default', async () => {
      using core = new Core()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.addFile({
        source: 'vi',
        name: 'foo2.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      core.clear()
      expect(core.getState()).toMatchObject({
        totalProgress: 0,
        allowNewUpload: true,
        error: null,
        recoveredState: null,
        files: {},
      })
    })

    it('should throw error if plugin does not allow removing files during an upload', () => {
      using core = new Core()
      const newState = {
        capabilities: {
          individualCancellation: false,
          uploadProgress: true,
          resumableUploads: false,
        },
        currentUploads: {
          upload1: {
            fileIDs: [
              'uppy-file1/jpg-1e-image/jpeg',
              'uppy-file2/jpg-1e-image/jpeg',
              'uppy-file3/jpg-1e-image/jpeg',
            ],
          },
        },
      }
      // @ts-expect-error
      core.setState(newState)
      expect(() => {
        core.clear()
      }).toThrowError()
    })

    it('should not crash a running upload when clearing mid-upload', async () => {
      using core = new Core()
      let settle!: () => void
      core.addUploader(
        () =>
          new Promise<void>((resolve) => {
            settle = resolve
          }),
      )
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      const upload = core.upload()
      await vi.waitFor(() => expect(settle).toBeDefined())
      core.clear()
      expect(core.getState().currentUploads).toEqual({})
      settle()

      await expect(upload).resolves.toMatchObject({
        successful: [],
        failed: [],
      })
    })

    it('should not crash an upload cleared from postprocess-complete', async () => {
      using core = new Core()
      core.addUploader((fileIDs) => {
        for (const id of fileIDs) {
          core.emit('upload-success', core.getFile(id), { status: 200 })
        }
        return Promise.resolve()
      })
      core.addPostProcessor(() => Promise.resolve())
      core.on('postprocess-complete', () => core.clear())
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      await expect(core.upload()).resolves.toMatchObject({
        successful: [],
        failed: [],
      })
      expect(core.getState().currentUploads).toEqual({})
    })
  })

  describe('checkRestrictions', () => {
    it('should enforce the maxNumberOfFiles rule', async () => {
      using core = new Core({
        restrictions: {
          maxNumberOfFiles: 1,
        },
      })

      // add 2 files
      core.addFile({
        source: 'vi',
        name: 'foo1.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })
      try {
        core.addFile({
          source: 'vi',
          name: 'foo2.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(RestrictionError)
        expect(err).toHaveProperty('message', 'You can only upload 1 file')
        expect(core.getState().info[0].message).toEqual(
          'You can only upload 1 file',
        )
      }
    })

    it('should not enforce the maxNumberOfFiles rule for ghost files', async () => {
      using core = new Core({
        restrictions: {
          maxNumberOfFiles: 1,
        },
      })

      const data = await fetchTestImage()
      const data2 = await fetchTestImage()
      expect(() => {
        // add 1 ghost file
        const fileId1 = core.addFile({
          source: 'vi',
          name: 'foo1.jpg',
          type: 'image/jpeg',
          data,
        })
        core.setFileState(fileId1, { isGhost: true })

        // add another file
        core.addFile({
          source: 'vi',
          name: 'foo2.jpg',
          type: 'image/jpeg',
          data: data2,
        })
      }).not.toThrowError()
    })

    it.skip('should enforce the minNumberOfFiles rule')

    it('should enforce the allowedFileTypes rule', async () => {
      using core = new Core({
        restrictions: {
          allowedFileTypes: ['image/gif', 'image/png'],
        },
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo2.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(RestrictionError)
        expect(err).toHaveProperty(
          'message',
          'You can only upload: image/gif, image/png',
        )
        expect(core.getState().info[0].message).toEqual(
          'You can only upload: image/gif, image/png',
        )
      }
    })

    it('should enforce the allowedFileTypes rule with file extensions', async () => {
      using core = new Core({
        restrictions: {
          allowedFileTypes: ['.gif', '.jpg', '.jpeg'],
        },
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo2.png',
          type: '',
          data: await fetchTestImage(),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toHaveProperty(
          'message',
          'You can only upload: .gif, .jpg, .jpeg',
        )
        expect(core.getState().info[0].message).toEqual(
          'You can only upload: .gif, .jpg, .jpeg',
        )
      }

      const data = await fetchTestImage()
      expect(() =>
        core.addFile({
          source: 'vi',
          name: 'foo2.JPG',
          type: '',
          data,
        }),
      ).not.toThrow()
    })

    it('should enforce the maxFileSize rule', async () => {
      using core = new Core({
        restrictions: {
          maxFileSize: 1234,
        },
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toHaveProperty(
          'message',
          'foo.jpg exceeds maximum allowed size of 1.2 KB',
        )
        expect(core.getState().info[0].message).toEqual(
          'foo.jpg exceeds maximum allowed size of 1.2 KB',
        )
      }
    })

    it('should enforce the minFileSize rule', async () => {
      using core = new Core({
        restrictions: {
          minFileSize: 1073741824,
        },
      })

      try {
        core.addFile({
          source: 'vi',
          name: 'foo.jpg',
          type: 'image/jpeg',
          data: await fetchTestImage(),
        })
        throw new Error('should have thrown')
      } catch (err) {
        expect(err).toHaveProperty(
          'message',
          'This file is smaller than the allowed size of 1 GB',
        )
        expect(core.getState().info[0].message).toEqual(
          'This file is smaller than the allowed size of 1 GB',
        )
      }
    })

    it('should enforce the maxTotalFileSize rule', async () => {
      using core = new Core({
        restrictions: {
          maxTotalFileSize: 20000,
        },
      })

      const foo = await fetchTestImage()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: foo,
      })

      const foo1 = await fetchTestImage()
      expect(() => {
        core.addFile({
          source: 'vi',
          name: 'foo1.jpg',
          type: 'image/jpeg',
          data: foo1,
        })
      }).toThrow(
        new RestrictionError(
          'You selected 34 KB of files, but maximum allowed size is 20 KB',
        ),
      )
    })

    it('should report error on validateSingleFile', async () => {
      using core = new Core({
        restrictions: {
          minFileSize: 300000,
        },
      })

      using core2 = new Core({
        restrictions: {
          allowedFileTypes: ['image/png'],
        },
      })

      const newFile = {
        source: 'vi',
        name: 'foo1.jpg',
        extension: 'jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
        isFolder: false,
        mimeType: 'image/jpeg',
        modifiedDate: '2016-04-13T15:11:31.204Z',
        size: 270733,
      }

      const validateRestrictions1 = core.validateSingleFile(newFile)
      const validateRestrictions2 = core2.validateSingleFile(newFile)

      expect(validateRestrictions1).toEqual(
        'This file is smaller than the allowed size of 293 KB',
      )
      expect(validateRestrictions2).toEqual('You can only upload: image/png')
    })

    it('should emit `restriction-failed` event when some rule is violated', () => {
      const maxFileSize = 100
      using core = new Core({
        restrictions: {
          maxFileSize,
        },
      })
      const restrictionsViolatedEventMock = vi.fn()
      const file = {
        source: 'vi',
        type: 'image/jpeg',
        name: 'test.jpg',
        data: new Blob([new Uint8Array(2 * maxFileSize)]),
      }
      const errorMessage = core.i18n('exceedsSize', {
        file: file.name,
        size: prettierBytes(maxFileSize),
      })
      try {
        core.on('restriction-failed', restrictionsViolatedEventMock)
        core.addFile(file)
      } catch {
        // Ignore errors
      }

      expect(restrictionsViolatedEventMock.mock.calls.length).toEqual(1)
      expect(restrictionsViolatedEventMock.mock.calls[0][0].name).toEqual(
        file.name,
      )
      expect(restrictionsViolatedEventMock.mock.calls[0][1].message).toEqual(
        errorMessage,
      )
    })
  })

  describe('actions', () => {
    it('should update the state when receiving the error event', () => {
      using core = new Core()
      core.emit('error', new Error('foooooo'))
      expect(core.getState().error).toEqual('foooooo')
    })

    it('should update the state when receiving the upload-error event', () => {
      using core = new Core()
      core.setState({
        files: {
          // @ts-expect-error
          fileId: {
            id: 'fileId',
            name: 'filename',
          },
        },
      })
      core.emit(
        'upload-error',
        core.getFile('fileId'),
        new Error('this is the error'),
      )
      expect(core.getState().info).toEqual([
        {
          message: 'Failed to upload filename',
          details: 'this is the error',
          type: 'error',
        },
      ])
    })

    it('should show a translated message for network errors', () => {
      using core = new Core({
        locale: {
          strings: { networkError: 'translated network error' },
          pluralize: () => 0,
        },
      })
      core.setState({
        files: {
          // @ts-expect-error
          fileId: {
            id: 'fileId',
            name: 'filename',
          },
        },
      })
      const error = new NetworkError(new Error('Failed to fetch'))
      core.emit('upload-error', core.getFile('fileId'), error)
      expect(core.getFile('fileId').error).toEqual('translated network error')
      expect(core.getState().info).toEqual([
        {
          message: 'Failed to upload filename',
          details: 'translated network error',
          type: 'error',
        },
      ])
      expect(error.message).toMatch(/network error/)
    })

    it('should keep the message of an error that wraps a network error', () => {
      using core = new Core({
        locale: {
          strings: { networkError: 'translated network error' },
          pluralize: () => 0,
        },
      })
      core.setState({
        files: {
          // @ts-expect-error
          fileId: {
            id: 'fileId',
            name: 'filename',
          },
        },
      })
      const error = new ErrorWithCause('Could not post https://example.com', {
        cause: new NetworkError(new Error('Failed to fetch')),
      })
      core.emit('upload-error', core.getFile('fileId'), error)
      expect(core.getFile('fileId').error).toEqual(
        'Could not post https://example.com',
      )
    })

    it('should translate a copied network error', () => {
      using core = new Core({
        locale: {
          strings: { networkError: 'translated network error' },
          pluralize: () => 0,
        },
      })
      core.setState({
        files: {
          // @ts-expect-error
          fileId: {
            id: 'fileId',
            name: 'filename',
          },
        },
      })
      // @uppy/transloadit re-emits errors copied onto a plain Error like this.
      const networkError = new NetworkError(new Error('Failed to fetch'))
      const error = Object.assign(new Error(networkError.message), networkError)
      core.emit('upload-error', core.getFile('fileId'), error)
      expect(core.getFile('fileId').error).toEqual('translated network error')
    })

    it('should keep a network error message that was customized', () => {
      using core = new Core({
        locale: {
          strings: { networkError: 'translated network error' },
          pluralize: () => 0,
        },
      })
      core.setState({
        files: {
          // @ts-expect-error
          fileId: {
            id: 'fileId',
            name: 'filename',
          },
        },
      })
      // As a Tus onError callback can do before the error is emitted.
      const error = new NetworkError(new Error('Failed to fetch'))
      error.message = 'Reconnect to the company VPN and retry'
      core.emit('upload-error', core.getFile('fileId'), error)
      expect(core.getFile('fileId').error).toEqual(
        'Reconnect to the company VPN and retry',
      )
    })

    it('should reset the error state when receiving the upload event', () => {
      using core = new Core()
      // @ts-expect-error test does not care about missing properties
      core.emit('error', { foo: 'bar' })
      // @ts-expect-error test does not care about missing properties
      core.emit('upload')
      expect(core.getState().error).toEqual(null)
    })
  })

  describe('updateOnlineStatus', () => {
    function mockNavigatorOnline(status: boolean) {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(status)
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should emit the correct event based on whether there is a network connection', () => {
      const onlineEventMock = vi.fn()
      const offlineEventMock = vi.fn()
      const backOnlineEventMock = vi.fn()
      using core = new Core()
      core.on('is-offline', offlineEventMock)
      core.on('is-online', onlineEventMock)
      core.on('back-online', backOnlineEventMock)

      mockNavigatorOnline(true)
      core.updateOnlineStatus()
      expect(onlineEventMock.mock.calls.length).toEqual(1)
      expect(offlineEventMock.mock.calls.length).toEqual(0)
      expect(backOnlineEventMock.mock.calls.length).toEqual(0)

      mockNavigatorOnline(false)
      core.updateOnlineStatus()
      expect(onlineEventMock.mock.calls.length).toEqual(1)
      expect(offlineEventMock.mock.calls.length).toEqual(1)
      expect(backOnlineEventMock.mock.calls.length).toEqual(0)

      mockNavigatorOnline(true)
      core.updateOnlineStatus()
      expect(onlineEventMock.mock.calls.length).toEqual(2)
      expect(offlineEventMock.mock.calls.length).toEqual(1)
      expect(backOnlineEventMock.mock.calls.length).toEqual(1)
    })
  })

  describe('initial online status check', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('should check the online status 3s after creation', () => {
      vi.useFakeTimers()
      const statusEventMock = vi.fn()
      {
        using core = new Core()
        core.on('is-offline', statusEventMock)
        core.on('is-online', statusEventMock)
        vi.advanceTimersByTime(3000)
        expect(statusEventMock).toHaveBeenCalledOnce()
      }
    })

    it('should not check the online status after destroy', () => {
      vi.useFakeTimers()
      const statusEventMock = vi.fn()
      {
        using core = new Core()
        core.on('is-offline', statusEventMock)
        core.on('is-online', statusEventMock)
      }
      vi.advanceTimersByTime(3000)
      expect(statusEventMock).not.toHaveBeenCalled()
    })
  })

  describe('info', () => {
    it('should set a string based message to be displayed infinitely', () => {
      const infoVisibleEvent = vi.fn()
      using core = new Core()
      core.on('info-visible', infoVisibleEvent)

      core.info('This is the message', 'info', 0)
      expect(core.getState().info).toEqual([
        {
          type: 'info',
          message: 'This is the message',
          details: null,
        },
      ])
      expect(infoVisibleEvent.mock.calls.length).toEqual(1)
    })

    it('should set a object based message to be displayed infinitely', () => {
      const infoVisibleEvent = vi.fn()
      using core = new Core()
      core.on('info-visible', infoVisibleEvent)

      core.info(
        {
          message: 'This is the message',
          details: {
            foo: 'bar',
          },
        },
        'warning',
        0,
      )
      expect(core.getState().info).toEqual([
        {
          type: 'warning',
          message: 'This is the message',
          details: {
            foo: 'bar',
          },
        },
      ])
      expect(infoVisibleEvent.mock.calls.length).toEqual(1)
    })

    it('should set an info message to be displayed for a period of time before hiding', async () => {
      const infoVisibleEvent = vi.fn()
      const infoHiddenEvent = vi.fn()
      using core = new Core()
      core.on('info-visible', infoVisibleEvent)
      core.on('info-hidden', infoHiddenEvent)

      core.info('This is the message', 'info', 100)
      expect(infoHiddenEvent.mock.calls.length).toEqual(0)

      await new Promise((resolve) => setTimeout(resolve, 110))
      expect(infoHiddenEvent.mock.calls.length).toEqual(1)
      expect(core.getState().info).toEqual([])
    })

    it('should hide an info message', () => {
      const infoVisibleEvent = vi.fn()
      const infoHiddenEvent = vi.fn()
      using core = new Core()
      core.on('info-visible', infoVisibleEvent)
      core.on('info-hidden', infoHiddenEvent)

      core.info('This is the message', 'info', 0)
      expect(infoHiddenEvent.mock.calls.length).toEqual(0)
      core.hideInfo()
      expect(infoHiddenEvent.mock.calls.length).toEqual(1)
      expect(core.getState().info).toEqual([])
    })

    it('should support multiple messages', () => {
      const infoVisibleEvent = vi.fn()
      const infoHiddenEvent = vi.fn()
      using core = new Core()

      core.on('info-visible', infoVisibleEvent)
      core.on('info-hidden', infoHiddenEvent)

      core.info('This is the message', 'info', 0)
      core.info('But this is another one', 'info', 0)

      expect(infoHiddenEvent.mock.calls.length).toEqual(0)
      expect(core.getState().info).toEqual([
        {
          type: 'info',
          message: 'This is the message',
          details: null,
        },
        {
          type: 'info',
          message: 'But this is another one',
          details: null,
        },
      ])
      core.hideInfo()

      expect(core.getState().info).toEqual([
        {
          type: 'info',
          message: 'But this is another one',
          details: null,
        },
      ])

      core.hideInfo()

      expect(infoHiddenEvent.mock.calls.length).toEqual(2)
      expect(core.getState().info).toEqual([])
    })
  })

  describe('createUpload', () => {
    it('should assign the specified files to a new upload', async () => {
      using core = new Core()
      core.addFile({
        source: 'vi',
        name: 'foo.jpg',
        type: 'image/jpeg',
        data: await fetchTestImage(),
      })

      // @ts-expect-error accessing private method
      core[Symbol.for('uppy test: createUpload')](
        Object.keys(core.getState().files),
      )
      const uploadId = Object.keys(core.getState().currentUploads)[0]
      const currentUploadsState: State<any, any>['currentUploads'] = {}
      currentUploadsState[uploadId] = {
        fileIDs: Object.keys(core.getState().files),
        step: 0,
        result: {},
      }
      expect(core.getState().currentUploads).toEqual(currentUploadsState)
    })
  })

  describe('i18n', () => {
    it('merges in custom locale strings', () => {
      using core = new Core({
        locale: {
          strings: {
            test: 'beep boop',
          },
          pluralize: () => 0,
        },
      })

      expect(core.i18n('exceedsSize')).toBe(
        '%{file} exceeds maximum allowed size of %{size}',
      )
      expect(core.i18n('test')).toBe('beep boop')
    })

    it('has the strings core itself uses without a locale pack', () => {
      const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
      using core = new Core({ logger })

      // Used by the Google Picker when adding the picked files fails
      expect(core.i18n('failedToAddFiles')).toBe('Failed to add files')
      expect(logger.error).not.toHaveBeenCalled()
    })

    it('gives plugins the English plural form for untranslated core strings', () => {
      // Russian has three forms: 21 takes the first one, English the second.
      const ruPluralize = (n: number) => {
        if (n % 10 === 1 && n % 100 !== 11) return 0
        if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100))
          return 1
        return 2
      }
      using core = new Core({
        locale: {
          strings: { files: { 0: '%{smart_count} файл', 1: 'x', 2: 'y' } },
          pluralize: ruPluralize,
        },
      })
      class TestPlugin<M extends Meta, B extends Body> extends BasePlugin<
        PluginOpts,
        M,
        B
      > {
        constructor(uppy: Core<M, B>) {
          super(uppy, {})
          this.id = 'TestPlugin'
          this.type = 'acquirer'
          this.i18nInit()
        }
      }
      core.use(TestPlugin)
      const plugin = core.getPlugin('TestPlugin')!

      expect(plugin.i18n('youCanOnlyUploadX', { smart_count: 21 })).toBe(
        'You can only upload 21 files',
      )
      expect(plugin.i18n('files', { smart_count: 21 })).toBe('21 файл')
    })
  })

  describe('default restrictions', () => {
    it('should be merged with supplied restrictions', () => {
      using core = new Core({
        restrictions: {
          maxNumberOfFiles: 3,
        },
      })

      expect(core.opts.restrictions.maxNumberOfFiles).toBe(3)
      expect(core.opts.restrictions.minNumberOfFiles).toBe(null)
    })
  })

  describe('log', () => {
    it('should log via provided logger function', () => {
      const myTestLogger = {
        debug: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      }

      using core = new Core({
        logger: myTestLogger,
      })

      core.log('test test')
      core.log('test test', 'error')
      core.log('test test', 'error')
      core.log('test test', 'warning')

      // logger.debug should have been called 1 time above,
      // but we call log in Core’s constructor to output VERSION, hence +1 here
      // @ts-expect-error
      expect(core.opts.logger.debug.mock.calls.length).toBe(2)
      // @ts-expect-error
      expect(core.opts.logger.error.mock.calls.length).toBe(2)
      // @ts-expect-error
      expect(core.opts.logger.warn.mock.calls.length).toBe(1)
    })

    it('should log via provided logger function, even if debug: true', () => {
      const myTestLogger = {
        debug: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      }

      using core = new Core({
        logger: myTestLogger,
        debug: true,
      })

      core.log('test test')
      core.log('test test', 'error')
      core.log('test test', 'error')
      core.log('test test', 'warning')

      // logger.debug should have been called 1 time above,
      // but we call log in Core’s constructor to output VERSION, hence +1 here
      // @ts-expect-error
      expect(core.opts.logger.debug.mock.calls.length).toBe(2)
      // @ts-expect-error
      expect(core.opts.logger.error.mock.calls.length).toBe(2)
      // logger.warn should have been called 1 time above,
      // but we warn in Core when using both logger and debug: true, hence +1 here
      // @ts-expect-error
      expect(core.opts.logger.warn.mock.calls.length).toBe(2)
    })

    it('should log to console when logger: Uppy.debugLogger or debug: true is set', () => {
      console.debug = vi.fn()
      console.error = vi.fn()

      using core = new Core({
        logger: debugLogger,
      })

      core.log('test test')
      core.log('beep boop')
      core.log('beep beep', 'error')

      // console.debug debug should have been called 2 times above,
      // ibut we call log n Core’ constructor to output VERSION, hence +1 here
      // @ts-expect-error
      expect(console.debug.mock.calls.length).toBe(3)
      // @ts-expect-error
      expect(console.error.mock.calls.length).toBe(1)

      // @ts-expect-error
      console.debug.mockClear()
      // @ts-expect-error
      console.error.mockClear()

      using core2 = new Core({
        debug: true,
      })

      core2.log('test test')
      core2.log('beep boop')
      core2.log('beep beep', 'error')

      // console.debug debug should have been called 2 times here,
      // but we call log in Core constructor to output VERSION, hence +1 here
      // @ts-expect-error
      expect(console.debug.mock.calls.length).toBe(3)
      // @ts-expect-error
      expect(console.error.mock.calls.length).toBe(1)
    })

    it('should only log errors to console when logger is not set', () => {
      console.debug = vi.fn()
      console.error = vi.fn()

      using core = new Core()

      core.log('test test')
      core.log('beep boop')
      core.log('beep beep', 'error')

      // @ts-expect-error
      expect(console.debug.mock.calls.length).toBe(0)
      // @ts-expect-error
      expect(console.error.mock.calls.length).toBe(1)
    })
  })
})
