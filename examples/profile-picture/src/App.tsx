import './app.css'

import Uppy from '@uppy/core'
import { UppyContextProvider } from '@uppy/react'
import XHRUpload from '@uppy/xhr-upload'
import { useState } from 'react'

import { ProfilePhoto } from './ProfilePhoto'

function createUppy() {
  return new Uppy({
    autoProceed: true,
    restrictions: {
      // One photo at a time: a newly picked one takes the place of the current
      // one, but only once it has passed the other restrictions below.
      maxNumberOfFiles: 1,
      whenFull: 'replace',
      allowedFileTypes: ['image/*'],
      maxFileSize: 5 * 1024 * 1024,
    },
  }).use(XHRUpload, {
    // A stand-in for your backend, see vite.config.ts.
    endpoint: '/api/avatar',
    formData: false,
    // Retry when the network or the server failed, not when the server
    // refused the photo: a refusal would only be refused again, or worse,
    // accepted after the user has moved on.
    shouldRetry: (xhr) => xhr.status === 0 || xhr.status >= 500,
  })
}

export default function App() {
  const [uppy] = useState(createUppy)

  return (
    <UppyContextProvider uppy={uppy}>
      <main className="mx-auto max-w-md px-5 py-12">
        <h1 className="text-3xl font-semibold tracking-tight">
          Profile picture
        </h1>
        <p className="mt-2 text-slate-600">
          A photo you can add, change and remove. Uppy holds one file at a time,
          so picking a new photo replaces the current one.
        </p>

        <ProfilePhoto />

        <h2 className="font-medium">Things to try</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>Choose a photo, or drop one on the circle.</li>
          <li>Choose another one. It takes the place of the first.</li>
          <li>
            Choose an image over 5 MB. It is refused and your current photo
            stays.
          </li>
          <li>Remove the photo.</li>
        </ul>
      </main>
    </UppyContextProvider>
  )
}
