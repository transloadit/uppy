import type { NextFunction, Response } from 'express'

import type { Request } from '../../types/express.js'

import { timingSafeEqual } from 'node:crypto'

import { publishAuthCallback } from '../auth-callback.js'
import { corsAllows, isOriginAllowed } from '../helpers/cors-origins.js'
import {
  authCallbackErrorHtml,
  authCallbackSuccessHtml,
  legacyAuthCallbackHtml,
} from '../helpers/html.js'
import * as oAuthState from '../helpers/oauth-state.js'
import logger from '../logger.js'
import { answerLoginFailed } from './callback.js'

export default async function sendToken(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const companion = req.companion
  const uppyAuthToken = companion.authToken
  const { secret } = companion.options

  // Only the token this session's own OAuth callback minted, and only once.
  const grant = req.session?.grant
  const pending = Buffer.from(grant?.pendingAuthToken ?? '')
  const given = Buffer.from(uppyAuthToken ?? '')
  if (
    pending.length === 0 ||
    pending.length !== given.length ||
    !timingSafeEqual(pending, given)
  ) {
    next()
    return
  }
  delete grant?.pendingAuthToken

  const { state } = oAuthState.getGrantDynamicFromRequest(req)
  if (!state) {
    next()
    return
  }

  const clientOrigin = oAuthState.getFromState(state, 'origin', secret)
  if (typeof clientOrigin !== 'string' || clientOrigin.length === 0) {
    next()
    return
  }
  const currentlyAllowed = await corsAllows(
    clientOrigin,
    companion.options.corsOrigins,
  )
  const authCallbackToken = oAuthState.getFromState(
    state,
    'authCallbackToken',
    secret,
  )
  const customerDefinedAllowedOrigins = oAuthState.getFromState(
    state,
    'customerDefinedAllowedOrigins',
    secret,
  )
  if (
    !currentlyAllowed ||
    (customerDefinedAllowedOrigins &&
      !isOriginAllowed(clientOrigin, customerDefinedAllowedOrigins))
  ) {
    // The pending token is gone: tell the waiting client the login failed.
    // Only the error goes to the refused origin, never the token.
    await answerLoginFailed(
      req,
      res,
      companion.options,
      { authCallbackToken, origin: clientOrigin },
      403,
    )
    return
  }

  // only new Uppy clients will set an authCallbackToken in the state
  // in that case, we send the token through the emitter.
  if (authCallbackToken) {
    try {
      await publishAuthCallback(
        authCallbackToken,
        { token: uppyAuthToken },
        companion.options,
      )
    } catch (err) {
      // The error page closes the window, which the client reports as a
      // canceled login.
      logger.error(err, 'callback.send-token.publish.error', req.id)
      res.status(500).send(authCallbackErrorHtml())
      return
    }
    res.send(authCallbackSuccessHtml())
  } else {
    // postMessage() delivers to the scheme://host:port of its target origin, so
    // that must be all the state holds (a trailing slash aside), not a longer
    // string that matched corsOrigins. A configured corsOrigins string lands
    // here as written, so its case and an explicit default port are kept.
    if (!/^[a-z][a-z\d+.-]*:\/\/[^/?#@\\]+\/?$/i.test(clientOrigin)) {
      next()
      return
    }
    // This is backwards compatible with old Uppy clients:
    res.send(
      legacyAuthCallbackHtml(
        { token: uppyAuthToken },
        clientOrigin.replace(/\/$/, ''),
      ),
    )
  }
}
