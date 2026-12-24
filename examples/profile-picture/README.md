# Profile picture

A Vite + React app with a profile photo that can be added, changed and removed.
It uses the `@uppy/react` hooks and a file limit of one with
[`whenFull: 'replace'`](https://uppy.io/docs/uppy/#replacing-files), so that
picking a new photo takes the place of the current one. Photos upload with
`@uppy/xhr-upload`.

The Uppy setup is in [`src/App.tsx`](src/App.tsx) and the photo control in
[`src/ProfilePhoto.tsx`](src/ProfilePhoto.tsx). What to look for:

- Dropping an image on the circle, clicking it, or using the button all add the
  file to the same Uppy instance (`useDropzone`, `useFileInput`).
- A new photo replaces the old one only after it has passed the type and size
  checks. Pick an image over 5 MB and the current photo stays.
- A headless UI has to report refused files itself, with the
  `restriction-failed` event.
- The server swaps the stored photo when a new upload has arrived, and deletes
  it only when the user removes it. A failed upload costs nothing.

## Run it in this repository

From the repository root:

```sh
corepack yarn install
corepack yarn build
corepack yarn workspace example-profile-picture dev
```

Then open <http://localhost:5173>.

## Run it on its own

```sh
npx degit transloadit/uppy/examples/profile-picture my-app
cd my-app
npm install
npm run dev
```

This installs the latest Uppy release from npm.

## What else it needs

Nothing. Uploads go to a small in-memory endpoint defined in
[`vite.config.ts`](vite.config.ts), a stand-in for your own backend. Nothing
leaves your machine, and photos are gone when the dev server stops.
