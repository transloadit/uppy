import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { afterEach, test } from 'node:test'

import {
  trackDemoInstance,
  trackPlausibleEvent,
  transloaditClickProps,
} from '../src/utils/plausible.ts'

afterEach(() => {
  delete globalThis.window
})

test('tracking is a no-op during server rendering', () => {
  trackPlausibleEvent('Install Copy')
  assert.equal(typeof window, 'undefined')
})

test('events queue in order until Plausible loads', () => {
  globalThis.window = {}
  trackPlausibleEvent('Install Copy', { type: 'agent-prompt' })
  trackPlausibleEvent('Demo Start', { page: 'home' })
  assert.deepEqual(window.plausible.q, [
    ['Install Copy', { props: { type: 'agent-prompt' } }],
    ['Demo Start', { props: { page: 'home' } }],
  ])
})

test('an existing Plausible function receives events directly', (t) => {
  const plausible = t.mock.fn()
  globalThis.window = { plausible }
  const props = { type: 'command', target: 'React', packageManager: 'npm' }
  trackPlausibleEvent('Install Copy', props)
  trackPlausibleEvent('Test')
  assert.equal(window.plausible, plausible)
  assert.deepEqual(
    plausible.mock.calls.map((call) => call.arguments),
    [
      ['Install Copy', { props }],
      ['Test', undefined],
    ],
  )
})

test('a throwing Plausible script cannot interrupt copies or demo uploads', () => {
  globalThis.window = {
    plausible() {
      throw new Error('Analytics unavailable')
    },
  }
  const uppy = new EventEmitter()
  trackDemoInstance(uppy, 'examples')

  assert.doesNotThrow(() => trackPlausibleEvent('Install Copy'))
  assert.doesNotThrow(() => uppy.emit('file-added'))
  assert.doesNotThrow(() => uppy.emit('upload', 'batch-1', [{ id: 'f1' }]))
})

test('tracking tolerates a read-only Plausible property', () => {
  globalThis.window = Object.freeze({ plausible: undefined })
  assert.doesNotThrow(() => trackPlausibleEvent('Transloadit Click'))
})

test('Transloadit clicks include only campaign, placement and pathname', () => {
  assert.deepEqual(
    transloaditClickProps(
      'https://Transloadit.com/pricing/?utm_campaign=uppy-docs&utm_content=companion-pricing&other=ignored#plans',
    ),
    {
      campaign: 'uppy-docs',
      placement: 'companion-pricing',
      destination: '/pricing/',
    },
  )
  assert.deepEqual(transloaditClickProps('http://transloadit.com'), {
    campaign: 'untagged',
    placement: 'unknown',
    destination: '/',
  })
})

test('invalid links, other hosts, downloads and assets are ignored', () => {
  for (const href of [
    'invalid',
    '/pricing/',
    'https:transloadit.com',
    'https://transloadit.com:bad/',
    'mailto:hello@transloadit.com',
    'ftp://transloadit.com/',
    'https://user:pass@transloadit.com/',
    'https://transloadit.com:8080/',
    'https://api2.transloadit.com/',
    'https://community.transloadit.com/',
    'https://releases.transloadit.com/',
    'https://transloadit.com.example.org/',
    'https://transloadit.com/logo.svg#icon',
    'https://transloadit.com/static/file',
    'https://transloadit.com/assets/file',
    'https://transloadit.com/downloads/latest',
    'https://transloadit.com/file?download',
  ]) {
    assert.equal(transloaditClickProps(href), null, href)
  }
})

test('empty or missing file batches do not count as demo uploads', () => {
  globalThis.window = {}
  const uppy = new EventEmitter()
  trackDemoInstance(uppy, 'examples')

  uppy.emit('upload', 'empty', [])
  uppy.emit('upload', 'missing')
  assert.equal(window.plausible, undefined)

  uppy.emit('upload', 'batch-1', [{ id: 'f1' }])
  assert.deepEqual(window.plausible.q, [
    ['Demo Upload', { props: { page: 'examples' } }],
  ])
})

test('each demo reports its first file and every nonempty upload with only the page', () => {
  globalThis.window = {}
  for (const page of ['home', 'examples', 'guide-custom-ui']) {
    const uppy = new EventEmitter()
    trackDemoInstance(uppy, page)
    trackDemoInstance(uppy, page)
    uppy.emit('file-added', { name: 'first.txt', size: 123 })
    uppy.emit('file-added', { name: 'second.txt', size: 456 })
    uppy.emit('upload', 'batch-1', [{ id: 'first' }, { id: 'second' }])
    uppy.emit('upload', 'batch-2', [{ id: 'third' }])
    assert.deepEqual(window.plausible.q.splice(0), [
      ['Demo Start', { props: { page } }],
      ['Demo Upload', { props: { page } }],
      ['Demo Upload', { props: { page } }],
    ])
  }
})

test('demo tracking cleanup unregisters listeners before teardown', () => {
  globalThis.window = {}
  const uppy = new EventEmitter()
  const untrack = trackDemoInstance(uppy, 'examples')
  assert.equal(typeof untrack, 'function')

  untrack()
  uppy.emit('file-added', { name: 'late.txt', size: 10 })
  uppy.emit('upload', 'batch-late', [{ id: 'late' }])
  assert.equal(window.plausible, undefined)
})
