import type { OnChanges, OnDestroy, SimpleChanges } from '@angular/core'
import type { Body, Meta, Uppy } from '@uppy/core'
import type { DashboardOptions } from '@uppy/dashboard'

import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  inject,
} from '@angular/core'
import Dashboard from '@uppy/dashboard'

import { UppyAngularWrapper } from '../../utils/wrapper'

@Component({
  selector: 'uppy-dashboard-modal',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
})
export class DashboardModalComponent<M extends Meta, B extends Body>
  extends UppyAngularWrapper<M, B, DashboardOptions<M, B>, Dashboard<M, B>>
  implements OnDestroy, OnChanges
{
  el = inject(ElementRef)

  // Left unset on purpose: the wrapper creates (and destroys) its own instance in
  // `onMount` when nothing is passed in, so we never build one just to throw it away.
  @Input() uppy: Uppy<M, B> | undefined | null
  @Input() props: DashboardOptions<M, B> = {}
  @Input() open: boolean = false

  /** Inserted by Angular inject() migration for backwards compatibility */
  constructor(...args: unknown[])

  constructor() {
    super()
  }

  ngOnInit() {
    this.onMount(
      {
        id: 'angular:DashboardModal',
        inline: false,
        target: this.el.nativeElement,
      },
      Dashboard,
    )
    // Angular runs `ngOnChanges` before `ngOnInit`, so the initial value of
    // `open` — which only ever shows up in that first `SimpleChanges` — has to
    // be applied here, once the plugin actually exists.
    if (this.open) {
      this.plugin!.openModal()
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    // The first `ngOnChanges` runs before `ngOnInit`, when there is no plugin
    // to talk to yet. Every input still carries `previousValue: undefined` at
    // that point, so nothing is lost by skipping it: `ngOnInit` mounts the
    // plugin with the current `props` and applies the current `open` value.
    // There is also no plugin after installing on a new `uppy` failed.
    const previousPlugin = this.plugin
    this.handleChanges(changes, Dashboard)
    if (this.plugin === undefined) return

    if (this.plugin !== previousPlugin) {
      // A new `uppy` got a freshly installed plugin, which starts out closed.
      if (this.open) {
        this.plugin!.openModal()
      }
    } else if (changes['open'] && this.open !== changes['open'].previousValue) {
      if (this.open && !changes['open'].previousValue) {
        this.plugin!.openModal()
      }
      if (!this.open && changes['open'].previousValue) {
        this.plugin!.closeModal()
      }
    }
  }

  ngOnDestroy(): void {
    this.uninstall()
  }
}
