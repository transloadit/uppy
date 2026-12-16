# Companion

<img src="https://uppy.io/img/logo.svg" width="120" alt="Uppy logo: a smiling puppy above a pink upwards arrow" align="right">

[![npm version](https://img.shields.io/npm/v/@uppy/companion.svg?style=flat-square)](https://www.npmjs.com/package/@uppy/companion)

Companion is a server integration for
[Uppy](https://github.com/transloadit/uppy) file uploader.

It handles the server-to-server communication between your server and file
storage providers such as Google Drive, Dropbox, etc. **Companion is
not a target to upload files to**. For this, use a <https://tus.io> server (if
you want resumable) or your existing Apache/Nginx server (if you don’t).
[See here for full documentation](https://uppy.io/docs/companion/).

## Install

```bash
npm install @uppy/companion
```

If you don’t have a Node.js project with a `package.json`, you can install
Companion globally with `npm install -g @uppy/companion` (or pin a specific
major version, e.g. `@uppy/companion@7`, so upgrades are intentional).

## Usage

Companion 7 is built on Express 5 and can either be mounted into an existing
Express 5 server or run as a standalone server:

### Plug to an existing server

```javascript
import express from 'express'
import session from 'express-session'
import * as companion from '@uppy/companion'

const app = express()
app.use(express.json())
app.use(session({ secret: 'some secrety secret', resave: false, saveUninitialized: false }))
// ...
// Mount Companion after express.json() and express-session middleware:
const options = {
  secret: 'some secret',
  corsOrigins: ['https://my-app.com'],
  uploadUrls: ['https://my-app.com/uploads'],
  providerOptions: {
    drive: {
      key: 'GOOGLE_KEY',
      secret: 'GOOGLE_SECRET',
    },
  },
  server: {
    host: 'localhost:3020',
    protocol: 'http',
  },
  filePath: '/path/to/folder/',
}

const { app: companionApp } = companion.app(options)
app.use(companionApp)
```

To enable companion socket for realtime feed to the client while upload is going
on, you call the `socket` method like so.

```javascript
// ...
const server = app.listen(PORT)

// Pass the same `options` object you passed to `companion.app(options)` —
// `companion.socket` needs `options.server` to compute the external base path
// for incoming WS URLs (important behind reverse proxies).
companion.socket(server, options)
```

### Native Transloadit Storage credentials

The `transloadit-storage` provider accepts either its existing server-side `workspaces` credential
map or a `credentialsSecret`, never both. Dynamic mode uses the configured `apiEndpoint` to resolve
credentials for the immutable Workspace ID in a verified browser grant. It requires a matching
API2 File Library credential resolver, a server-only shared secret of at least 32 characters, and an
`https:` `apiEndpoint` (plain `http:` is accepted only for `localhost`).
Do not send this secret or Workspace Auth Secrets to the browser. Browser grants remain the only
client-supplied authorization, with their existing expiry, prefix and scope checks.

Dynamic credentials are refreshed by the cached S3 client’s credential provider. Enrolling another
Workspace therefore needs no Companion restart; API2 owns admission and checks it on each request.
Resolver errors fail closed, without falling back to a static map or global S3 credentials.

### Run as standalone server

Please make sure that the required env variables are set before running/using
Companion as a standalone server.
[See standalone mode documentation](https://uppy.io/docs/companion/#standalone-mode).

```bash
$ companion
```

Standalone configuration can also come from `COMPANION_CONFIG_JSON` (a JSON object),
`COMPANION_CONFIG_FILE` (a JSON file path), or `companion --config path/to/config.json`
(`-c` also works). A command-line path takes precedence over `COMPANION_CONFIG_FILE`.
Empty or whitespace-only inline JSON is treated as unset. Choose either inline JSON
or a file; setting both is an error. Configuration values
override environment-derived options, and explicit options passed to `standalone()`
override both.

If you cloned the repo from GitHub and want to run it as a standalone server,
you may also run the following command from within its directory

```bash
npm start
```

### Deploy to heroku

Companion can also be deployed to [Heroku](https://www.heroku.com)

```sh
mkdir uppy-companion && cd uppy-companion

git init

echo 'export COMPANION_PORT=$PORT' > .profile
echo 'node_modules' > .gitignore
echo '{
  "name": "uppy-companion",
  "version": "1.0.0",
  "scripts": {
    "start": "companion"
  },
  "dependencies": {
    "@uppy/companion": "latest"
  }
}' > package.json

npm i

git add . && git commit -am 'first commit'

heroku create

git push heroku master
```

Make sure you set the required
[environment variables](https://uppy.io/docs/companion/#standalone-mode).

See [full documentation](https://uppy.io/docs/companion/)
