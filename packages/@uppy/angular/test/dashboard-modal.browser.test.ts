// The components are compiled at runtime (JIT), so the compiler has to be loaded first.
import '@angular/compiler'

import type Dashboard from '@uppy/dashboard'

import { ChangeDetectorRef, Component, inject } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing'
import { Uppy } from '@uppy/core'
import { afterEach, beforeAll, expect, it } from 'vitest'

import { DashboardModalComponent } from '../src/public-api'

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting())
})

// Destroyed after the fixtures, which leave instances passed in to the caller.
const instances: Uppy[] = []
function newUppy() {
  const uppy = new Uppy()
  instances.push(uppy)
  return uppy
}

afterEach(() => {
  // Also destroys the fixtures created in the test.
  TestBed.resetTestingModule()
  for (const uppy of instances.splice(0)) uppy.destroy()
})

@Component({
  template: `<uppy-dashboard-modal [uppy]="uppy" [open]="open" [props]="props" />`,
  imports: [DashboardModalComponent],
})
class HostComponent {
  cdr = inject(ChangeDetectorRef)
  uppy = newUppy()
  open = true
  props = { id: 'Modal', animateOpenClose: false }

  set(patch: Partial<Pick<HostComponent, 'uppy' | 'open'>>) {
    Object.assign(this, patch)
    this.cdr.markForCheck()
  }
}

function render(initial: Partial<Pick<HostComponent, 'open'>> = {}) {
  const fixture = TestBed.createComponent(HostComponent)
  Object.assign(fixture.componentInstance, initial)
  fixture.detectChanges()
  const update = (patch: Parameters<HostComponent['set']>[0]) => {
    fixture.componentInstance.set(patch)
    fixture.detectChanges()
  }
  return { host: fixture.componentInstance, update }
}

function isHidden(uppy: Uppy) {
  return uppy.getPlugin<Dashboard<any, any>>('Modal')!.getPluginState().isHidden
}

it('opens the modal when `open` is initially true', () => {
  // This used to throw "Cannot read properties of undefined (reading 'openModal')",
  // because Angular calls `ngOnChanges` before `ngOnInit` mounts the plugin.
  const { host, update } = render({ open: true })
  expect(isHidden(host.uppy)).toBe(false)

  update({ open: false })
  expect(isHidden(host.uppy)).toBe(true)

  update({ open: true })
  expect(isHidden(host.uppy)).toBe(false)
})

// Regression guard only: this also passed before the fix for the test above.
it('keeps the modal closed when `open` is initially false', () => {
  const { host, update } = render({ open: false })
  expect(isHidden(host.uppy)).toBe(true)

  update({ open: true })
  expect(isHidden(host.uppy)).toBe(false)
})

it('keeps the modal open when the `uppy` instance is swapped', () => {
  const { update } = render({ open: true })
  const next = newUppy()
  update({ uppy: next })
  expect(isHidden(next)).toBe(false)

  update({ open: false })
  expect(isHidden(next)).toBe(true)
})

it('keeps the modal closed when the `uppy` instance is swapped while closed', () => {
  const { host, update } = render({ open: false })
  const previous = host.uppy
  const next = newUppy()
  update({ uppy: next })
  expect(previous.getPlugin('Modal')).toBeUndefined()
  expect(isHidden(next)).toBe(true)

  update({ open: true })
  expect(isHidden(next)).toBe(false)
})

it('applies `open: false` that changes together with `uppy`', () => {
  const { host, update } = render({ open: true })
  const previous = host.uppy
  const next = newUppy()
  update({ uppy: next, open: false })
  expect(previous.getPlugin('Modal')).toBeUndefined()
  expect(isHidden(next)).toBe(true)

  update({ open: true })
  expect(isHidden(next)).toBe(false)
})

it('applies `open: true` that changes together with `uppy`', () => {
  const { host, update } = render({ open: false })
  const previous = host.uppy
  const next = newUppy()
  update({ uppy: next, open: true })
  expect(previous.getPlugin('Modal')).toBeUndefined()
  expect(isHidden(next)).toBe(false)

  update({ open: false })
  expect(isHidden(next)).toBe(true)
})
