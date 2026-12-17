# Profile picture

An account page where the profile photo can be added, changed and removed. It
uses Uppy's headless React hooks and the
[`singleFile`](https://uppy.io/docs/uppy/#singlefile) option, so that picking a
new photo takes the place of the current one.

What it shows:

- Dropping an image on the photo, clicking it, or using the button all add the
  file to the same Uppy instance (`useDropzone`, `useFileInput`).
- A new photo replaces the old one only after it has passed the type and size
  checks. Pick a PDF or a file over 5 MB and the current photo stays.
- A headless UI has to report refused files itself, with the
  `restriction-failed` event.
- The server swaps the stored photo when a new upload has arrived, and deletes
  it only when the user removes it. A failed upload costs nothing.
- The photo is shown in three places from one piece of Uppy state.

The Uppy setup is in [`src/profilePhoto.ts`](src/profilePhoto.ts) and the
upload control in [`src/LendingCard.tsx`](src/LendingCard.tsx).

## Run it

From the repository root:

```sh
corepack yarn install
corepack yarn build
corepack yarn workspace example-profile-picture dev
```

Uploads go to a small in-memory endpoint defined in
[`vite.config.ts`](vite.config.ts), a stand-in for your own backend. Nothing
leaves your machine, and photos are gone when the dev server stops.
