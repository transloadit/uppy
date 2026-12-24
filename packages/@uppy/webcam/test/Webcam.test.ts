import { Uppy } from '@uppy/core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import Webcam from '../lib/index.js'

// The getMediaRecorderOptions tests replace it with a stub.
const RealMediaRecorder = globalThis.MediaRecorder

describe('Webcam', () => {
  it('uses the camera translation even with a custom plugin ID', () => {
    using uppy = new Uppy().use(Webcam, { id: 'Recorder' })
    const webcam = uppy.getPlugin<Webcam<any, any>>('Recorder')!

    uppy.setOptions({ locale: { strings: { pluginNameCamera: 'Record' } } })
    expect(webcam.title).toBe('Record')

    webcam.title = 'My camera'
    uppy.setOptions({ locale: { strings: { pluginNameCamera: 'My camera' } } })
    uppy.setOptions({ locale: { strings: {} } })
    expect(webcam.title).toBe('My camera')
  })

  it('keeps the camera name configured in the plugin locale', () => {
    using uppy = new Uppy().use(Webcam, {
      locale: { strings: { pluginNameCamera: 'Front camera' } },
    })
    uppy.setOptions({ locale: { strings: { cancel: 'Stop' } } })
    const webcam = uppy.getPlugin('Webcam')!
    expect(webcam.title).toBe('Front camera')

    webcam.setOptions({ locale: { strings: { pluginNameCamera: 'Camera' } } })
    uppy.setOptions({ locale: { strings: { pluginNameCamera: 'Record' } } })
    expect(webcam.title).toBe('Camera')
  })

  describe('_getMediaRecorderOptions', () => {
    it('should not have a mimeType set if no preferences given', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: () => true,
      }

      using uppy = new Uppy().use(Webcam)
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).not.toBeDefined()
    })

    it('should use preferredVideoMimeType', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: (ty) => ty === 'video/webm',
      }

      using uppy = new Uppy().use(Webcam, {
        preferredVideoMimeType: 'video/webm',
      })
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).toEqual('video/webm')
    })

    it('should not use preferredVideoMimeType if it is not supported', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: (ty) => ty === 'video/webm',
      }

      using uppy = new Uppy().use(Webcam, {
        preferredVideoMimeType: 'video/mp4',
      })
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).not.toBeDefined()
    })

    it('should pick type based on `allowedFileTypes`', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: () => true,
      }

      using uppy = new Uppy({
        restrictions: { allowedFileTypes: ['video/mp4', 'video/webm'] },
      }).use(Webcam)
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).toEqual('video/mp4')
    })

    it('should use first supported type from allowedFileTypes', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: (ty) => ty === 'video/webm',
      }

      using uppy = new Uppy({
        restrictions: { allowedFileTypes: ['video/mp4', 'video/webm'] },
      }).use(Webcam)
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).toEqual('video/webm')
    })

    it('should prefer preferredVideoMimeType over allowedFileTypes', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: () => true,
      }

      using uppy = new Uppy({
        restrictions: { allowedFileTypes: ['video/mp4', 'video/webm'] },
      }).use(Webcam, {
        preferredVideoMimeType: 'video/webm',
      })
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).toEqual('video/webm')
    })

    it('should not use allowedFileTypes if they are unsupported', () => {
      // @ts-expect-error
      globalThis.MediaRecorder = {
        isTypeSupported: () => false,
      }

      using uppy = new Uppy({
        restrictions: { allowedFileTypes: ['video/mp4', 'video/webm'] },
      }).use(Webcam)
      expect(
        uppy.getPlugin('Webcam')?.getMediaRecorderOptions().mimeType,
      ).toEqual(undefined)
    })
  })

  describe('takeSnapshot', () => {
    it('can take a snapshot after onBeforeSnapshot rejects', async () => {
      const onBeforeSnapshot = vi
        .fn()
        .mockRejectedValueOnce(new Error('not now'))
        .mockResolvedValue(undefined)
      using uppy = new Uppy().use(Webcam, { onBeforeSnapshot })
      const webcam = uppy.getPlugin('Webcam')!
      webcam.getVideoElement = () => document.createElement('video')

      await expect(webcam.takeSnapshot()).rejects.toThrow('not now')
      await webcam.takeSnapshot()

      expect(webcam.getPluginState().capturedSnapshot).toMatch(/^blob:/)
    })
  })

  describe('start and stop', () => {
    const deferred = <T>() => {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }

    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('stops a stream that arrives after the camera was stopped', async () => {
      const stream = document.createElement('canvas').captureStream()
      const permission = deferred<MediaStream>()
      vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockResolvedValue([])
      vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockReturnValue(
        permission.promise,
      )
      using uppy = new Uppy().use(Webcam)
      const webcam = uppy.getPlugin('Webcam')!

      const started = webcam.start()
      await vi.waitFor(() =>
        expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled(),
      )
      await webcam.stop()
      permission.resolve(stream)
      await started

      expect(stream.getTracks().map((track) => track.readyState)).toEqual([
        'ended',
      ])
      expect(webcam.stream).toBeNull()
      expect(webcam.getPluginState().cameraReady).toBe(false)
    })

    it('stops a camera still starting when the Dashboard closes its panel', async () => {
      const stream = document.createElement('canvas').captureStream()
      const permission = deferred<MediaStream>()
      vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockResolvedValue([])
      vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockReturnValue(
        permission.promise,
      )
      using uppy = new Uppy().use(Webcam)
      const webcam = uppy.getPlugin('Webcam')!

      const started = webcam.start()
      await vi.waitFor(() =>
        expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled(),
      )
      // closing another plugin's panel leaves the camera alone
      const stop = vi.spyOn(webcam, 'stop')
      // @ts-expect-error not typed because we do not depend on @uppy/dashboard
      uppy.emit('dashboard:close-panel', 'OtherPlugin')
      expect(stop).not.toHaveBeenCalled()
      // what the Dashboard emits when the panel closes during the prompt
      // @ts-expect-error not typed because we do not depend on @uppy/dashboard
      uppy.emit('dashboard:close-panel', 'Webcam')
      permission.resolve(stream)
      await started

      expect(stream.getTracks().map((track) => track.readyState)).toEqual([
        'ended',
      ])
      expect(webcam.stream).toBeNull()
    })

    it('does not ask for camera access after being stopped', async () => {
      const devices = deferred<MediaDeviceInfo[]>()
      vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockReturnValue(
        devices.promise,
      )
      const getUserMedia = vi
        .spyOn(navigator.mediaDevices, 'getUserMedia')
        .mockRejectedValue(new Error('denied'))
      using uppy = new Uppy().use(Webcam)
      const webcam = uppy.getPlugin('Webcam')!

      const started = webcam.start()
      await webcam.stop()
      devices.resolve([])
      await started

      expect(getUserMedia).not.toHaveBeenCalled()
    })

    it('stays ready while switching cameras', async () => {
      const streams: MediaStream[] = []
      vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockResolvedValue([
        { kind: 'videoinput', deviceId: 'cam-1' },
        { kind: 'videoinput', deviceId: 'cam-2' },
      ] as MediaDeviceInfo[])
      const getUserMedia = vi
        .spyOn(navigator.mediaDevices, 'getUserMedia')
        .mockImplementation(() => {
          const stream = document.createElement('canvas').captureStream()
          streams.push(stream)
          return Promise.resolve(stream)
        })
      using uppy = new Uppy().use(Webcam)
      const webcam = uppy.getPlugin('Webcam')!
      await webcam.start()
      expect(webcam.getPluginState().cameraReady).toBe(true)

      const readiness: boolean[] = []
      uppy.on('state-update', () => {
        readiness.push(webcam.getPluginState().cameraReady)
      })
      webcam.changeVideoSource('cam-2')
      await vi.waitFor(() => expect(webcam.stream).toBe(streams[1]))

      expect(readiness).not.toContain(false)
      expect(getUserMedia.mock.lastCall?.[0]?.video).toMatchObject({
        deviceId: 'cam-2',
      })
      expect(streams[0]!.getTracks()[0]!.readyState).toBe('ended')
    })

    it('keeps the new camera when switching while recording', async () => {
      const streams: MediaStream[] = []
      vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockResolvedValue([
        { kind: 'videoinput', deviceId: 'cam-1' },
        { kind: 'videoinput', deviceId: 'cam-2' },
      ] as MediaDeviceInfo[])
      vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(
        () => {
          const stream = document.createElement('canvas').captureStream()
          streams.push(stream)
          return Promise.resolve(stream)
        },
      )
      vi.stubGlobal('MediaRecorder', RealMediaRecorder)
      using uppy = new Uppy().use(Webcam)
      const webcam = uppy.getPlugin('Webcam')!
      await webcam.start()
      webcam.startRecording()
      expect(webcam.getPluginState().isRecording).toBe(true)

      webcam.changeVideoSource('cam-2')
      await vi.waitFor(() =>
        expect(webcam.getPluginState().isRecording).toBe(false),
      )

      expect(webcam.stream).toBe(streams[1])
      expect(webcam.webcamActive).toBe(true)
      expect(streams[1]!.getTracks()[0]!.readyState).toBe('live')
    })
  })
})
