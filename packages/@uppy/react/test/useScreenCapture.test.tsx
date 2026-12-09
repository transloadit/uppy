import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import { UppyContextProvider, useScreenCapture } from '@uppy/react'
import ScreenCapture from '@uppy/screen-capture'
import { StrictMode, useEffect, useState } from 'react'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

function fakeScreen() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 48
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'red'
  ctx.fillRect(0, 0, 64, 48)

  const streams: MediaStream[] = []
  const getDisplayMedia = vi
    .spyOn(navigator.mediaDevices, 'getDisplayMedia')
    .mockImplementation(() => {
      const stream = canvas.captureStream()
      streams.push(stream)
      return Promise.resolve(stream)
    })
  const micStreams: MediaStream[] = []
  const getUserMedia = vi
    .spyOn(navigator.mediaDevices, 'getUserMedia')
    .mockImplementation(() => {
      const stream = canvas.captureStream()
      micStreams.push(stream)
      return Promise.resolve(stream)
    })
  // Synthetic clicks grant no user activation, so Chromium rejects the
  // unmuted play() in captureScreenshot()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  return { streams, micStreams, getDisplayMedia, getUserMedia }
}

const isLive = (stream: MediaStream) =>
  stream.getTracks().every((track) => track.readyState === 'live')

function Capture({ onSubmit }: { onSubmit?: () => void }) {
  const screenCapture = useScreenCapture({ onSubmit })
  const { start, stop } = screenCapture

  useEffect(() => {
    start()
    return () => stop()
  }, [start, stop])

  return (
    <div>
      <video {...screenCapture.getVideoProps()} />
      <button {...screenCapture.getScreenshotButtonProps()}>screenshot</button>
      <button {...screenCapture.getSubmitButtonProps()}>submit</button>
      <button {...screenCapture.getDiscardButtonProps()}>discard</button>
      <button type="button" onClick={() => start()}>
        start capture
      </button>
      <button type="button" onClick={() => stop()}>
        stop capture
      </button>
    </div>
  )
}

function setup(
  ui: React.ReactNode,
  uppyOpts?: ConstructorParameters<typeof Uppy<any, any>>[0],
) {
  const uppy = new Uppy<any, any>(uppyOpts).use(ScreenCapture)
  const result = render(
    <UppyContextProvider uppy={uppy}>{ui}</UppyContextProvider>,
  )
  return {
    uppy,
    ...result,
    // Unmount first, the hook reads the plugin's state while mounted
    [Symbol.dispose]() {
      result.unmount()
      uppy.destroy()
    },
  }
}

const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement

async function click(name: string) {
  await act(async () => button(name).click())
}

async function waitForReady() {
  await waitFor(() => expect(button('screenshot').disabled).toBe(false))
}

describe('useScreenCapture', () => {
  let display: ReturnType<typeof fakeScreen>

  beforeEach(() => {
    display = fakeScreen()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows the stopped state when stop() is called while mounted', async () => {
    using _ = setup(<Capture />)
    await waitForReady()

    await click('stop capture')

    await waitFor(() => expect(button('screenshot').disabled).toBe(true))
    expect(isLive(display.streams[0]!)).toBe(false)

    await click('start capture')
    await waitForReady()
    expect(display.getDisplayMedia).toHaveBeenCalledTimes(2)
  })

  it('keeps capturing when the parent passes a new inline onSubmit', async () => {
    const calls: number[] = []
    function Parent() {
      const [renders, setRenders] = useState(0)
      return (
        <>
          <button type="button" onClick={() => setRenders((n) => n + 1)}>
            rerender
          </button>
          <Capture onSubmit={() => calls.push(renders)} />
        </>
      )
    }
    using _ = setup(<Parent />)
    await waitForReady()

    await click('rerender')
    await click('rerender')

    expect(display.getDisplayMedia).toHaveBeenCalledTimes(1)
    expect(isLive(display.streams[0]!)).toBe(true)

    await click('screenshot')
    await waitFor(() => expect(button('submit').disabled).toBe(false))
    await click('submit')
    expect(calls).toEqual([2])
  })

  it('does not call onSubmit or drop the preview when restrictions reject the capture', async () => {
    const onSubmit = vi.fn()
    using rendered = setup(<Capture onSubmit={onSubmit} />, {
      restrictions: { allowedFileTypes: ['application/pdf'] },
    })
    const { uppy } = rendered
    await waitForReady()

    await click('screenshot')
    await waitFor(() => expect(button('submit').disabled).toBe(false))
    await click('submit')

    expect(uppy.getFiles()).toHaveLength(0)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(button('submit').disabled).toBe(false)
    expect(isLive(display.streams[0]!)).toBe(true)

    await click('discard')
    await waitForReady()
  })

  it('still submits with an older @uppy/screen-capture whose submit() returns nothing', async () => {
    const onSubmit = vi.fn()
    using rendered = setup(<Capture onSubmit={onSubmit} />)
    const { uppy } = rendered
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    const submit = plugin.submit.bind(plugin)
    vi.spyOn(plugin, 'submit').mockImplementation(() => {
      submit()
      return undefined as never
    })
    await waitForReady()

    await click('screenshot')
    await waitFor(() => expect(button('submit').disabled).toBe(false))
    await click('submit')

    expect(plugin.submit).toHaveBeenCalledOnce()
    expect(uppy.getFiles()).toHaveLength(1)
    expect(onSubmit).toHaveBeenCalledOnce()
    await waitFor(() => expect(isLive(display.streams[0]!)).toBe(false))
  })

  it('stops the stream of a superseded start in StrictMode', async () => {
    using uppy = new Uppy().use(ScreenCapture)
    render(
      <StrictMode>
        <UppyContextProvider uppy={uppy}>
          <Capture />
        </UppyContextProvider>
      </StrictMode>,
    )
    await waitForReady()

    expect(display.streams.map(isLive)).toEqual([false, true])

    cleanup()
    expect(display.streams.map(isLive)).toEqual([false, false])
  })

  it('stops a stream that resolves after unmounting', async () => {
    let resolve!: () => void
    display.getDisplayMedia.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        resolve = r
      })
      const stream = document.createElement('canvas').captureStream()
      display.streams.push(stream)
      return stream
    })
    using rendered = setup(<Capture />)
    const { unmount } = rendered
    await waitFor(() => expect(resolve).toBeDefined())

    unmount()
    await act(async () => resolve())

    await waitFor(() => expect(display.streams).toHaveLength(1))
    expect(isLive(display.streams[0]!)).toBe(false)
  })

  it('stops a stream that resolves after the plugin is removed', async () => {
    let resolve!: () => void
    display.getDisplayMedia.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        resolve = r
      })
      const stream = document.createElement('canvas').captureStream()
      display.streams.push(stream)
      return stream
    })
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    const started = plugin.start()
    await waitFor(() => expect(resolve).toBeDefined())

    uppy.removePlugin(plugin)
    resolve()
    await started

    expect(display.streams).toHaveLength(1)
    expect(isLive(display.streams[0]!)).toBe(false)
  })

  it('stops the microphone when screen sharing is ended from the browser', async () => {
    using _ = setup(<Capture />)
    await waitForReady()
    expect(display.micStreams).toHaveLength(1)
    const stopMic = vi.spyOn(display.micStreams[0]!.getTracks()[0]!, 'stop')

    // Like the browser's "Stop sharing" button: the screen stream goes inactive
    for (const track of display.streams[0]!.getTracks()) track.stop()

    await waitFor(() => expect(button('screenshot').disabled).toBe(true))
    expect(stopMic).toHaveBeenCalled()
    expect(isLive(display.micStreams[0]!)).toBe(false)
  })

  it('stops a microphone stream that resolves after screen sharing was ended', async () => {
    let grantMic!: () => void
    display.getUserMedia.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        grantMic = r
      })
      const stream = document.createElement('canvas').captureStream()
      display.micStreams.push(stream)
      return stream
    })
    using rendered = setup(<Capture />)
    const plugin =
      rendered.uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    await waitForReady()
    expect(grantMic).toBeDefined()

    // "Stop sharing" while the microphone prompt is still open, then grant it
    for (const track of display.streams[0]!.getTracks()) track.stop()
    await waitFor(() => expect(button('screenshot').disabled).toBe(true))
    await act(async () => grantMic())

    await waitFor(() => expect(display.micStreams).toHaveLength(1))
    await waitFor(() => expect(isLive(display.micStreams[0]!)).toBe(false))
    expect(plugin.audioStream).toBeNull()
    expect(plugin.getPluginState().audioStreamActive).toBe(false)

    await click('start capture')
    await waitForReady()
    await waitFor(() => expect(plugin.audioStream).toBe(display.micStreams[1]))
    expect(plugin.videoStream).toBe(display.streams[1])
    expect(isLive(display.streams[1]!)).toBe(true)
    expect(isLive(display.micStreams[1]!)).toBe(true)
  })

  it('stops the microphone when the video track ends without an inactive event', async () => {
    using rendered = setup(<Capture />)
    const plugin =
      rendered.uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    await waitForReady()
    const streamInactivated = vi.spyOn(plugin, 'streamInactivated')

    // Browsers that do not fire `inactive` on the stream still end the track
    await act(() => {
      display.streams[0]!.getVideoTracks()[0]!.dispatchEvent(new Event('ended'))
    })

    await waitFor(() => expect(button('screenshot').disabled).toBe(true))
    expect(isLive(display.streams[0]!)).toBe(false)
    expect(isLive(display.micStreams[0]!)).toBe(false)

    // Stopping the tracks fires `inactive` as well; it is handled only once
    display.streams[0]!.dispatchEvent(new Event('inactive'))
    expect(streamInactivated).toHaveBeenCalledTimes(1)
  })

  it('stops recording, then the microphone, when screen sharing ends mid-recording', async () => {
    // A microphone stream with a real audio track, so it is recorded too
    const audioContext = new AudioContext()
    onTestFinished(() => audioContext.close())
    const oscillator = audioContext.createOscillator()
    const mic = audioContext.createMediaStreamDestination()
    oscillator.connect(mic)
    oscillator.start()
    display.getUserMedia.mockImplementationOnce(() => {
      display.micStreams.push(mic.stream)
      return Promise.resolve(mic.stream)
    })
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    await plugin.start()
    await waitFor(() => expect(plugin.audioStream).toBe(mic.stream))

    plugin.startRecording()
    await waitFor(() =>
      expect(plugin.getPluginState().status).toBe('recording'),
    )
    expect(plugin.outputStream!.getAudioTracks()).toHaveLength(1)
    const stopRecorder = vi.spyOn(plugin.recorder!, 'stop')
    const stopMic = vi.spyOn(mic.stream.getAudioTracks()[0]!, 'stop')

    for (const track of display.streams[0]!.getTracks()) track.stop()

    await waitFor(() =>
      expect(plugin.getPluginState()).toMatchObject({
        status: 'captured',
        recording: false,
        streamActive: false,
        audioStreamActive: false,
      }),
    )
    expect(plugin.getPluginState().recordedVideo).toBeTruthy()
    expect(isLive(mic.stream)).toBe(false)
    expect(stopRecorder.mock.invocationCallOrder[0]).toBeLessThan(
      stopMic.mock.invocationCallOrder[0]!,
    )
  })

  it('stops the microphone when the screen picker is denied', async () => {
    display.getDisplayMedia.mockRejectedValueOnce(
      new DOMException('Permission denied', 'NotAllowedError'),
    )
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    await plugin.start()

    expect(display.micStreams).toHaveLength(1)
    expect(isLive(display.micStreams[0]!)).toBe(false)
    expect(plugin.audioStream).toBeNull()
    expect(plugin.getPluginState()).toMatchObject({
      status: 'error',
      audioStreamActive: false,
    })
  })

  it('stops a microphone stream that resolves after the screen picker was denied', async () => {
    let grantMic!: () => void
    display.getUserMedia.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        grantMic = r
      })
      const stream = document.createElement('canvas').captureStream()
      display.micStreams.push(stream)
      return stream
    })
    display.getDisplayMedia.mockRejectedValueOnce(
      new DOMException('Permission denied', 'NotAllowedError'),
    )
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    await plugin.start()
    grantMic()

    await waitFor(() => expect(display.micStreams).toHaveLength(1))
    await waitFor(() => expect(isLive(display.micStreams[0]!)).toBe(false))
    expect(plugin.audioStream).toBeNull()
    expect(plugin.getPluginState().audioStreamActive).toBe(false)
  })

  it('asks for the screen and microphone once when start() is called twice', async () => {
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    await Promise.all([plugin.start(), plugin.start()])

    expect(display.getDisplayMedia).toHaveBeenCalledTimes(1)
    expect(display.getUserMedia).toHaveBeenCalledTimes(1)
    expect(plugin.videoStream).toBe(display.streams[0])
    expect(plugin.audioStream).toBe(display.micStreams[0])
  })

  it('asks for the screen once when a screenshot is taken while start() waits for the picker', async () => {
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    await Promise.all([plugin.start(), plugin.captureScreenshot()])

    expect(display.getDisplayMedia).toHaveBeenCalledTimes(1)
    expect(plugin.videoStream).toBe(display.streams[0])
    expect(plugin.getPluginState().status).toBe('captured')
  })

  it('does not report an error when stop() runs while startRecording() waits for the picker', async () => {
    let resolve!: () => void
    display.getDisplayMedia.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        resolve = r
      })
      const stream = document.createElement('canvas').captureStream()
      display.streams.push(stream)
      return stream
    })
    using uppy = new Uppy().use(ScreenCapture)
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    plugin.startRecording()
    plugin.stop()
    resolve()

    await waitFor(() => expect(display.streams).toHaveLength(1))
    expect(isLive(display.streams[0]!)).toBe(false)
    // Let startRecording() settle
    await new Promise((r) => setTimeout(r, 0))
    expect(plugin.getPluginState()).toMatchObject({
      status: 'init',
      screenRecError: null,
      recording: false,
    })
  })

  it('ignores the old stream going inactive after stop() and start()', async () => {
    using rendered = setup(<Capture />)
    const { uppy } = rendered
    await waitForReady()
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!

    await act(() => {
      plugin.stop()
      return plugin.start()
    })
    await waitForReady()
    expect(display.streams).toHaveLength(2)
    expect(display.micStreams).toHaveLength(2)

    // `stop()` makes the old stream inactive; dispatch the event explicitly so
    // it is guaranteed to arrive after the new stream is set
    await act(() => {
      display.streams[0]!.dispatchEvent(new Event('inactive'))
    })

    expect(plugin.videoStream).toBe(display.streams[1])
    expect(plugin.audioStream).toBe(display.micStreams[1])
    expect(isLive(display.streams[1]!)).toBe(true)
    expect(isLive(display.micStreams[1]!)).toBe(true)
    expect(plugin.getPluginState()).toMatchObject({
      status: 'ready',
      streamActive: true,
      audioStreamActive: true,
    })
    expect(button('screenshot').disabled).toBe(false)
  })

  it('does not touch state or the Dashboard when a stream goes inactive after removing the plugin', async () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    onTestFinished(() => target.remove())
    using uppy = new Uppy()
      .use(Dashboard, { inline: true, target })
      .use(ScreenCapture, { target: Dashboard })
    const dashboard = uppy.getPlugin<Dashboard<any, any>>('Dashboard')!
    const plugin = uppy.getPlugin<ScreenCapture<any, any>>('ScreenCapture')!
    await plugin.start()
    expect(display.streams).toHaveLength(1)
    const hideAllPanels = vi.spyOn(dashboard, 'hideAllPanels')

    uppy.removePlugin(plugin)
    expect(uppy.getState().plugins.ScreenCapture).toBeUndefined()
    display.streams[0]!.dispatchEvent(new Event('inactive'))

    expect(uppy.getState().plugins.ScreenCapture).toBeUndefined()
    expect(hideAllPanels).not.toHaveBeenCalled()
  })
})
