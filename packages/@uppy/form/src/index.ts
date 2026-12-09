import type {
  Body,
  DefinePluginOpts,
  Meta,
  UIPluginOptions,
  Uppy,
  UppyEventMap,
} from '@uppy/core'

import { BasePlugin } from '@uppy/core'
import { findDOMElement } from '@uppy/core/utils'
import importedGetFormData from 'get-form-data'

import packageJson from '../package.json' with { type: 'json' }

declare module '@uppy/core' {
  export interface PluginTypeRegistry<M extends Meta, B extends Body> {
    Form: Form<M, B>
  }
}

/**
 * Get the `default` property of an object.
 *
 * This is a helper function to get imports of poorly packaged dependencies.
 *
 * @param input
 *   The object to return, or whose `default` property to return.
 * @returns
 *   The `default` property of the input, or the input itself
 */
function defaultInterop<T extends {}>(
  input: T,
): T extends { default: any } ? T['default'] : T {
  return ('default' in input ? input.default : input) as T extends {
    default: any
  }
    ? T['default']
    : T
}

const getFormData = defaultInterop(importedGetFormData)

type Result<M extends Meta, B extends Body> = Parameters<
  UppyEventMap<M, B>['complete']
>[0]

export interface FormOptions extends UIPluginOptions {
  resultName?: string
  getMetaFromForm?: boolean
  addResultToForm?: boolean
  submitOnSuccess?: boolean
  triggerUploadOnSubmit?: boolean
}

const defaultOptions = {
  resultName: 'uppyResult',
  getMetaFromForm: true,
  addResultToForm: true,
  submitOnSuccess: false,
  triggerUploadOnSubmit: false,
}

type Opts = DefinePluginOpts<FormOptions, keyof typeof defaultOptions>

function assertHTMLFormElement(input: Node | null): HTMLFormElement {
  if (input == null || input.nodeName !== 'FORM') {
    throw new Error('ASSERTION FAILED: the target is not a <form> element', {
      cause: input,
    })
  }
  return input as any
}

export default class Form<M extends Meta, B extends Body> extends BasePlugin<
  Opts,
  M,
  B
> {
  static VERSION = packageJson.version

  #form!: HTMLFormElement

  /** Uploads started with no files, which may submit the form empty. */
  #emptyUploads = new Set<string>()

  constructor(uppy: Uppy<M, B>, opts?: FormOptions) {
    super(uppy, { ...defaultOptions, ...opts })
    this.type = 'acquirer'
    this.id = this.opts.id || 'Form'

    this.handleFormSubmit = this.handleFormSubmit.bind(this)
    this.handleUploadStart = this.handleUploadStart.bind(this)
    this.handleCancelAll = this.handleCancelAll.bind(this)
    this.handleSuccess = this.handleSuccess.bind(this)
    this.addResultToForm = this.addResultToForm.bind(this)
    this.getMetaFromForm = this.getMetaFromForm.bind(this)
  }

  handleUploadStart(uploadID?: string, files?: unknown[]): void {
    if (uploadID && files?.length === 0) this.#emptyUploads.add(uploadID)
    if (this.opts.getMetaFromForm) {
      this.getMetaFromForm()
    }
  }

  handleCancelAll(): void {
    this.#emptyUploads.clear()
  }

  handleSuccess(result: Result<M, B>): void {
    if (this.opts.addResultToForm) {
      this.addResultToForm(result)
    }

    const startedEmpty =
      result.uploadID != null && this.#emptyUploads.delete(result.uploadID)
    const uploaded = new Set(result.successful?.map((file) => file.id))
    if (
      this.opts.submitOnSuccess &&
      !result.failed?.length &&
      // Nothing uploaded: cancelled, or superseded by a retry.
      (result.successful?.length || startedEmpty) &&
      // Single-file retries complete on their own: wait for the rest.
      Object.keys(this.uppy.getState().currentUploads).length === 0 &&
      this.uppy.getFiles().every(
        (file) =>
          // An uploader may resolve without emitting upload-success.
          (file.progress.uploadComplete || uploaded.has(file.id)) &&
          !file.error &&
          !file.progress.postprocess,
      )
    ) {
      // Returns true if the element's child controls satisfy their validation constraints.
      // When false is returned, cancelable invalid events are fired for each invalid child
      // and validation problems are reported to the user.
      if (this.#form.reportValidity()) {
        this.#form.submit()
      }
    }
  }

  handleFormSubmit(ev: Event): void {
    if (this.opts.triggerUploadOnSubmit) {
      ev.preventDefault()
      const elements = Array.from((ev.target as HTMLFormElement).elements)
      const disabledByUppy: HTMLButtonElement[] = []
      for (const el of elements) {
        const isButton =
          el.tagName === 'BUTTON' ||
          (el.tagName === 'INPUT' &&
            (el as HTMLButtonElement).type === 'submit')
        if (isButton && !(el as HTMLButtonElement).disabled) {
          ;(el as HTMLButtonElement).disabled = true
          disabledByUppy.push(el as HTMLButtonElement)
        }
      }
      this.uppy
        .upload()
        .then(
          () => {
            for (const button of disabledByUppy) {
              button.disabled = false
            }
          },
          (err) => {
            for (const button of disabledByUppy) {
              button.disabled = false
            }
            throw err
          },
        )
        .catch((err) => {
          this.uppy.log(err.stack || err.message || err)
        })
    }
  }

  addResultToForm(result: Result<M, B>): void {
    this.uppy.log('[Form] Adding result to the original form:')
    this.uppy.log(result)

    let resultInput: HTMLInputElement | null = this.#form.querySelector(
      `[name="${this.opts.resultName}"]`,
    )
    if (resultInput) {
      // Append new result to the previous result array.
      // If the previous result is empty, or not an array,
      // set it to an empty array.
      let updatedResult: any
      try {
        updatedResult = JSON.parse(resultInput.value)
      } catch (_err) {
        // Nothing, since we check for array below anyway
      }

      if (!Array.isArray(updatedResult)) {
        updatedResult = []
      }
      updatedResult.push(result)
      resultInput.value = JSON.stringify(updatedResult)
      return
    }

    resultInput = document.createElement('input')
    resultInput.name = this.opts.resultName
    resultInput.type = 'hidden'
    resultInput.value = JSON.stringify([result])

    this.#form.appendChild(resultInput)
  }

  getMetaFromForm(): void {
    const formMeta = getFormData(this.#form)
    // We want to exclude meta the the Form plugin itself has added
    // See https://github.com/transloadit/uppy/issues/1637
    delete formMeta[this.opts.resultName]
    this.uppy.setMeta(formMeta as Partial<M>)
  }

  override install(): void {
    this.#form = assertHTMLFormElement(findDOMElement(this.opts.target))

    this.#form.addEventListener('submit', this.handleFormSubmit)
    this.uppy.on('upload', this.handleUploadStart)
    this.uppy.on('cancel-all', this.handleCancelAll)
    this.uppy.on('complete', this.handleSuccess)
  }

  override uninstall(): void {
    this.#form.removeEventListener('submit', this.handleFormSubmit)
    this.uppy.off('upload', this.handleUploadStart)
    this.uppy.off('cancel-all', this.handleCancelAll)
    this.uppy.off('complete', this.handleSuccess)
    this.#emptyUploads.clear()
  }
}
