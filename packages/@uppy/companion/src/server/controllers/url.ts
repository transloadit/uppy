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
import { userError } from '../provider/errorCodes.js'

const getValidURL = (req: Request): string | undefined => {
  const { url } = asRecord(req.body)
  return typeof url === 'string' &&
    validateURL(url, req.companion.options.allowLocalUrls)
    ? url
    : undefined
}

function mapUrlError(err: unknown) {
  // Timeouts and temporary DNS failures can be on Companion's side.
  if (
    err instanceof RequestError &&
    !asRecord(err.cause)['dnsQueryFailed'] &&
    ['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'].includes(
      err.code,
    )
  ) {
    return userError(
      'URL_CANNOT_CONNECT',
      'Cannot connect to the server hosting this file',
    )
  }
  return err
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
    if (respondWithError(mapUrlError(err), res, message)) return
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
    if (respondWithError(mapUrlError(err), res)) return
    res.status(500).json({ message: 'failed to fetch URL' })
  }
}

export default () =>
  express
    .Router()
    .post('/meta', express.json({ inflate: false }), meta)
    .post('/get', express.json({ inflate: false }), get)
