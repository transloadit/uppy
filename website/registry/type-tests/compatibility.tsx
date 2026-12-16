import type { AwsBody } from '@uppy/aws-s3'
import type { Meta, UploadResult } from '@uppy/core'
import type { TusBody } from '@uppy/tus'

import Uppy from '@uppy/core'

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
  return <UppyDropzone uppy={uppy} showUploadButton={false} />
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
