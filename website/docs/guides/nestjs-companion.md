---
sidebar_position: 13
description: Mount Uppy Companion 7 as Express 5 middleware inside a NestJS application for remote file imports from Google Drive, Dropbox, and more.
---

# Companion in a NestJS app

[NestJS](https://nestjs.com/) runs on Express by default, so you can mount
[Companion](/docs/companion) in a Nest app the same way as in any
[Express app](/docs/companion#express-middleware-mode). Companion 7 is built on
Express 5, which `@nestjs/platform-express` 11 and later also use.

## Install

```shell
npm install @uppy/companion express-session
npm install -D @types/express-session
```

`@uppy/companion` is an ES module. If your Nest app compiles to CommonJS, run it
on Node.js 22.12 or later, which can `require()` ES modules.

## Mount Companion

Mount Companion in `main.ts` with `app.use()`, then attach its WebSocket server
to Nest’s HTTP server:

```ts
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import * as companion from '@uppy/companion'
import session from 'express-session'
import { AppModule } from './app.module'

const companionOptions = {
  secret: process.env.COMPANION_SECRET!,
  filePath: '/tmp/companion', // must exist and be writable
  // the origin(s) your Uppy app runs on
  corsOrigins: ['https://my-app.com'],
  // where Companion may send uploaded files
  uploadUrls: ['https://my-app.com/uploads'],
  server: {
    host: 'api.my-app.com',
    protocol: 'https',
    // must match the path passed to app.use() below
    path: '/companion',
  },
  providerOptions: {
    drive: {
      key: process.env.GOOGLE_DRIVE_KEY!,
      secret: process.env.GOOGLE_DRIVE_SECRET!,
    },
  },
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule)

  const { app: companionApp } = companion.app(companionOptions)
  app.use(
    '/companion',
    // Companion keeps OAuth state in the session
    session({
      secret: process.env.SESSION_SECRET!,
      resave: false,
      saveUninitialized: false,
    }),
    companionApp,
  )

  await app.listen(3000)
  companion.socket(app.getHttpServer(), companionOptions)
}
bootstrap()
```

`companion.socket()` must get the same options object as `companion.app()`. Set
`companionUrl` in Uppy’s provider plugins to `https://api.my-app.com/companion`.
See [Options](/docs/companion#options) for everything else Companion accepts.

The `express-session` default store keeps sessions in memory. When you run more
than one instance, use a shared store, such as Redis with `connect-redis`, and
also set Companion’s [`redisUrl`](/docs/companion#redisurl-companion_redis_url)
or `redisOptions`. Companion tells the browser about logins and upload progress
over a WebSocket, and without Redis an OAuth callback or upload handled by one
instance can’t reach a WebSocket connected to another. See
[Running many instances](/docs/companion#running-many-instances).

## Things to watch for

- **Body parsing:** Companion parses the request bodies it needs on its own. Nest
  adds its JSON and form parsers when the app starts, so middleware you add with
  `app.use()` before `app.listen()` runs ahead of them and you don’t need to
  disable them. Don’t mount Companion in a Nest middleware
  (`MiddlewareConsumer`): those run after Nest’s parsers, whose default 100 KB
  limit is lower than what some Companion routes accept.
- **CORS:** Companion sets its own CORS headers from `corsOrigins`. If you call
  `app.enableCors()`, call it after mounting Companion. Called before, it
  answers Companion’s preflight requests too and ignores `corsOrigins`.
- **Reverse proxy:** if a proxy in front of Nest adds a path prefix of its own,
  set [`server.implicitPath`](/docs/companion#server).
