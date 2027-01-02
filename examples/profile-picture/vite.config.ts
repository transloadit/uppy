import type { IncomingMessage, ServerResponse } from 'node:http'

import type { Plugin } from 'vite'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vite'

const MAX_BYTES = 5 * 1024 * 1024

/**
 * A stand-in for your own backend, so the example runs with nothing else
 * installed. It keeps the one current photo in memory:
 *
 *   POST   /api/avatar  the raw image as the body -> { url }
 *   GET    /api/avatar  the current photo
 *   DELETE /api/avatar  remove it
 *
 * A new photo replaces the stored one only when it has arrived in full, is an
 * image, and no newer request has come in since. An upload that fails or is
 * cancelled halfway leaves the previous photo in place.
 */
function avatarServer(): Plugin {
  let photo: { type: string; body: Buffer } | undefined
  // counts uploads and removals, so that a slow request cannot undo a newer one
  let latestRequest = 0

  async function receive(req: IncomingMessage, res: ServerResponse) {
    const type = req.headers['content-type'] ?? ''
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BYTES) {
        res.statusCode = 413
        res.end()
        return
      }
      chunks.push(chunk)
    }
    if (!type.startsWith('image/') || size === 0) {
      res.statusCode = 415
      res.end()
      return
    }
    // only a request that could be stored counts as the newest one
    const request = ++latestRequest
    // Local uploads finish instantly. Wait a moment so the progress ring is visible.
    await new Promise((resolve) => setTimeout(resolve, 900))
    if (!req.complete || res.destroyed) {
      res.destroy()
      return
    }
    if (request !== latestRequest) {
      // a newer upload or a removal came in meanwhile
      res.statusCode = 409
      res.end()
      return
    }
    photo = { type, body: Buffer.concat(chunks) }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ url: `/api/avatar?v=${request}` }))
  }

  function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.method === 'POST') {
      // a request that is cancelled halfway rejects; nothing was stored
      receive(req, res).catch(() => res.destroy())
    } else if (req.method === 'GET' && photo) {
      res.setHeader('Content-Type', photo.type)
      res.end(photo.body)
    } else if (req.method === 'DELETE') {
      latestRequest++
      photo = undefined
      res.statusCode = 204
      res.end()
    } else {
      res.statusCode = 404
      res.end()
    }
  }

  return {
    name: 'example-avatar-server',
    configureServer(server) {
      server.middlewares.use('/api/avatar', handle)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/avatar', handle)
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [avatarServer(), react(), tailwindcss()],
  test: {
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
})
