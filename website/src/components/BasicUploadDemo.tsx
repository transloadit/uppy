import '@uppy/react/css/style.css'

import {
  Dropzone,
  FilesList,
  UploadButton,
  UppyContextProvider,
} from '@uppy/react'
import { useEffect, useState } from 'react'
import { Tus, Uppy } from 'uppy'

import { trackDemoInstance } from '../utils/plausible'

export default function BasicUploadDemo() {
  const [uppy, setUppy] = useState<Uppy | null>(null)

  useEffect(() => {
    const instance = new Uppy().use(Tus, {
      endpoint: 'https://tusd.tusdemo.net/files/',
    })
    const untrack = trackDemoInstance(instance, 'guide-custom-ui')
    setUppy(instance)
    return () => {
      untrack()
      instance.destroy()
    }
  }, [])

  if (!uppy) return null

  return (
    <UppyContextProvider uppy={uppy}>
      <Dropzone />
      <FilesList />
      <UploadButton />
    </UppyContextProvider>
  )
}
