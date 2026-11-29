---
sidebar_position: 5
---

# Resumable uploads to Supabase Storage

Use [`@uppy/tus`](/docs/tus) to send files directly to Supabase Storage. The
browser authenticates each Tus request with the signed-in user’s Supabase
access token. Supabase applies your Storage policies to the upload.

## Set up the bucket

Create a private bucket named `uploads`. In the Supabase SQL editor, add an
insert policy that lets users upload to a folder named after their user ID.

```sql
create policy "Users can upload to their own folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'uploads'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
```

Configure the file size and MIME type restrictions your app needs on the
bucket. This policy grants upload access. Set up separate read policies or
signed download links if users also need to retrieve their files.

## Configure Uppy

```shell
npm install @uppy/core @uppy/dashboard @uppy/tus @supabase/supabase-js
```

Call this function in the browser after sign-in. Pass your application’s
Supabase client, the project reference from your Supabase project URL, and an
existing HTML element for the uploader. Initialize the Supabase client with
your project’s publishable key. Keep administrative keys on the server.

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Tus from '@uppy/tus'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

export async function setupUploader(supabase, projectRef, target) {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  if (!data.session) throw new Error('Sign in to upload files')
  const userId = data.session.user.id

  const uppy = new Uppy()
    .use(Dashboard, { inline: true, target })
    .use(Tus, {
      endpoint: `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`,
      chunkSize: 6 * 1024 * 1024,
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      allowedMetaFields: ['bucketName', 'objectName', 'contentType'],
      async onBeforeRequest(request) {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        if (data.session?.user.id !== userId) {
          throw new Error('Sign in again to continue this upload')
        }
        request.setHeader('Authorization', `Bearer ${data.session.access_token}`)
      },
    })

  uppy.on('file-added', (file) => {
    uppy.setFileMeta(file.id, {
      bucketName: 'uploads',
      objectName: `${userId}/${crypto.randomUUID()}`,
      contentType: file.type || 'application/octet-stream',
    })
  })

  return uppy
}
```

The direct Storage hostname and 6 MiB chunk size follow Supabase’s
[resumable uploads guide](https://supabase.com/docs/guides/storage/uploads/resumable-uploads).
Looking up the session before each request lets later chunks use a refreshed
token. The UUID gives each new upload its own object path, so files with the
same name can coexist. Use `uppy.destroy()` when removing the uploader.

To try resuming while signed in to the same account, select a file larger
than 6 MiB, pause it from the Dashboard after the first chunk, then resume it.
The next request continues from the offset Supabase already received.
