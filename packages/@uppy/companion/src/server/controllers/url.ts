import type { Response } from 'express'

import type { Request } from '../../types/express.js'

import express from 'express'
import { RequestError } from 'got'

import { downloadURL } from '../download.js'
import { getURLMeta, validateURL } from '../helpers/request.js'
import { asRecord } from '../helpers/type-guards.js'
import { startDownUpload } from '../helpers/upload.js'
import logger from '../logger.js'
import { respondWithError } from '../provider/error.js'

const getValidURL = (req: Request): string | undefined => {
  const { url } = asRecord(req.body)
  return typeof url === 'string' &&
    validateURL(url, req.companion.options.allowLocalUrls)
    ? url
    : undefined
}

function isUnreachable(err: unknown): boolean {
  // Node copies the first address's code onto the aggregate. Check all
  // attempts so a timeout isn't hidden by a refusal on another address.
  if (err instanceof AggregateError) {
    return err.errors.length > 0 && err.errors.every(isUnreachable)
  }
  const { code, dnsQueryFailed } = asRecord(err)
  return (
    !dnsQueryFailed &&
    typeof code === 'string' &&
    ['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)
  )
}

function respondWithUrlError(err: unknown, res: Response, message?: string) {
  if (err instanceof RequestError && isUnreachable(err.cause)) {
    // A bad gateway response keeps the download retryable in Uppy.
    res.status(502).json({
      code: 'URL_CANNOT_CONNECT',
      message: 'Cannot connect to the server hosting this file',
    })
    return true
  }
  return respondWithError(err, res, message)
}

/**
 * Fetch the size and content type of a URL.
 */
const meta = async (req: Request, res: Response): Promise<void> => {
  try {
    logger.debug('URL file import handler running', undefined, req.id)
    const { allowLocalUrls } = req.companion.options
    const url = getValidURL(req)
    if (!url) {
      logger.debug(
        'Invalid request body detected. Exiting url meta handler.',
        undefined,
        req.id,
      )
      res.status(400).json({ error: 'Invalid request body' })
      return
    }

    const urlMeta = await getURLMeta(url, allowLocalUrls)
    res.json(urlMeta)
  } catch (err) {
    logger.error(err, 'controller.url.meta.error', req.id)
    const message = 'failed to fetch URL metadata'
    if (respondWithUrlError(err, res, message)) return
    res.status(500).json({ message })
  }
}

/**
 * Import a file from a remote URL, then upload it to the specified destination.
 */
const get = async (req: Request, res: Response): Promise<void> => {
  logger.debug('URL file import handler running', undefined, req.id)
  const { allowLocalUrls } = req.companion.options
  const url = getValidURL(req)
  if (!url) {
    logger.debug(
      'Invalid request body detected. Exiting url import handler.',
      undefined,
      req.id,
    )
    res.status(400).json({ error: 'Invalid request body' })
    return
  }

  const download = () => downloadURL(url, allowLocalUrls, req.id)

  try {
    await startDownUpload({ req, res, download, getSize: undefined })
  } catch (err) {
    logger.error(err, 'controller.url.error', req.id)
    if (respondWithUrlError(err, res)) return
    res.status(500).json({ message: 'failed to fetch URL' })
  }
}

export default () =>
  express
    .Router()
    .post('/meta', express.json({ inflate: false }), meta)
    .post('/get', express.json({ inflate: false }), get)
