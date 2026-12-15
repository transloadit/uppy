# @uppy/angular

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/angular.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/angular)

Angular component wrappers around Uppy’s officially maintained UI plugins.

Uppy is being developed by the folks at [Transloadit](https://transloadit.com),
a versatile file encoding service.

## Example

```ts
import { Component, type OnDestroy } from '@angular/core'
import { DashboardComponent } from '@uppy/angular'
import Uppy from '@uppy/core'

@Component({
  selector: 'app-uploader',
  standalone: true,
  imports: [DashboardComponent],
  template: '<uppy-dashboard [uppy]="uppy"></uppy-dashboard>',
})
export class UploaderComponent implements OnDestroy {
  readonly uppy = new Uppy()

  ngOnDestroy(): void {
    this.uppy.destroy()
  }
}
```

Import `@uppy/core/css/style.min.css` and `@uppy/dashboard/css/style.min.css` in
your global stylesheet.

## Installation

```bash
npm install @uppy/core @uppy/angular @uppy/dashboard
```

## Documentation

- [Angular integration docs](https://uppy.io/docs/angular/)
- [Angular + Uppy + Transloadit guide](https://uppy.io/docs/guides/uppy-transloadit/#angular)

## License

[The MIT License](./LICENSE).
