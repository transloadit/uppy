import type { AwsBody } from '@uppy/aws-s3'
import type { Body, Meta, Restrictions, UploadResult } from '@uppy/core'
import type { TusBody } from '@uppy/tus'

import Uppy from '@uppy/core'

import { ImageUploader } from '@/components/image-uploader'
import { S3Uploader } from '@/components/s3-uploader'
import { TusUploader } from '@/components/tus-uploader'
import { UppyDropzone } from '@/components/uppy-dropzone'

interface CustomMeta extends Meta {
  folderId: string
}

export function DefaultUppyFixture() {
  const uppy = new Uppy()
  return <UppyDropzone uppy={uppy} note="Up to 5 files" />
}

export function AwsS3UppyFixture() {
  const uppy = new Uppy<Meta, AwsBody>()
  return <UppyDropzone uppy={uppy} />
}

export function CustomMetaTusUppyFixture() {
  const uppy = new Uppy<CustomMeta, TusBody>()
  return <UppyDropzone uppy={uppy} layout="grid" showUploadButton={false} />
}

export function ControlledImageUploaderFixtures() {
  const defaultUppy = new Uppy()
  const s3Uppy = new Uppy<Meta, AwsBody>()
  const tusUppy = new Uppy<CustomMeta, TusBody>()
  return (
    <>
      <ImageUploader uppy={defaultUppy} note="Up to 6 images" />
      <ImageUploader uppy={s3Uppy} disabled />
      <ImageUploader uppy={tusUppy} showUploadButton={false} />
    </>
  )
}

export function EndpointImageUploaderFixture(props: {
  id?: string | undefined
  className?: string | undefined
  quality?: number | undefined
  maxWidth?: number | undefined
  restrictions?: Partial<Restrictions> | undefined
  disabled?: boolean | undefined
  onComplete?: ((result: UploadResult<Meta, Body>) => void) | undefined
}) {
  return (
    <>
      <ImageUploader
        id={props.id}
        className={props.className}
        endpoint="/api/upload"
        method="POST"
        fieldName="image"
        headers={(file) => ({ 'x-file-name': file.name })}
        onBeforeRequest={(xhr) => {
          xhr.setRequestHeader('Authorization', 'Bearer refreshed')
        }}
        getResponseData={() => ({ ok: true })}
        quality={props.quality}
        maxWidth={props.maxWidth}
        maxHeight={2048}
        restrictions={props.restrictions}
        disabled={props.disabled}
        onComplete={(result) => {
          void result.successful?.[0]?.response?.body
          props.onComplete?.(result)
        }}
      />
      <ImageUploader endpoint="/api/upload" compress={false} />
    </>
  )
}

export function InvalidImageUploaderFixtures() {
  const uppy = new Uppy()
  const mixedSpread = { uppy, quality: 0.7 }
  return (
    <>
      {/* @ts-expect-error cannot combine uppy and endpoint */}
      <ImageUploader uppy={uppy} endpoint="/api/upload" />
      {/* @ts-expect-error cannot pass endpoint compression props with uppy */}
      <ImageUploader uppy={uppy} quality={0.7} />
      {/* @ts-expect-error spread objects must also enforce mutual exclusion */}
      <ImageUploader {...mixedSpread} />
      {/* @ts-expect-error showUploadButton is controlled-mode only */}
      <ImageUploader endpoint="/api/upload" showUploadButton={false} />
    </>
  )
}

export function S3UploaderFixture(props: {
  id?: string | undefined
  className?: string | undefined
  onComplete?: ((result: UploadResult<Meta, AwsBody>) => void) | undefined
}) {
  return (
    <S3Uploader
      id={props.id}
      className={props.className}
      signEndpoint="/api/s3/sign"
      signHeaders={async () => ({ Authorization: 'Bearer token' })}
      restrictions={{ maxNumberOfFiles: 3, maxFileSize: 10 * 1024 * 1024 }}
      onComplete={(result) => {
        const firstKey: string | undefined =
          result.successful?.[0]?.response?.body?.key
        void firstKey
        props.onComplete?.(result)
      }}
    />
  )
}

export function TusUploaderFixture(props: {
  id?: string | undefined
  className?: string | undefined
  onComplete?: ((result: UploadResult<Meta, TusBody>) => void) | undefined
}) {
  return (
    <TusUploader
      id={props.id}
      className={props.className}
      endpoint="https://tusd.tusdemo.net/files/"
      chunkSize={6 * 1024 * 1024}
      onBeforeRequest={(req) => {
        req.setHeader('Authorization', 'Bearer refreshed')
      }}
      onComplete={(result) => {
        void result.successful?.length
        props.onComplete?.(result)
      }}
    />
  )
}
