/**
 * oAuth callback.  Encrypts the access token and sends the new token with the response,
 */

import type { Response } from 'express'

import type { CompanionInitOptions } from '../../schemas/companion.js'
import type { Request } from '../../types/express.js'

import { publishAuthCallback } from '../auth-callback.js'
import {
  authCallbackErrorHtml,
  legacyAuthCallbackHtml,
} from '../helpers/html.js'
import * as tokenService from '../helpers/jwt.js'
import * as oAuthState from '../helpers/oauth-state.js'
import logger from '../logger.js'

/**
 * Answer a failed login so the Uppy client waiting on it hears about it.
 * Clients that set an authCallbackToken wait on a socket, which gets the error
 * (retained for a socket that subscribes late), and close the login window
 * themselves; older ones get a postMessage to `origin`, which carries only the
 * error.
 */
export async function answerLoginFailed(
  req: Request,
  res: Response,
  options: CompanionInitOptions,
  {
    authCallbackToken,
    origin,
  }: { authCallbackToken?: unknown; origin?: unknown },
  status: number,
): Promise<void> {
  if (typeof authCallbackToken === 'string' && authCallbackToken) {
    try {
      // No later failure may replace a login result still waiting for its
      // socket (e.g. after a reloaded or forged callback).
      await publishAuthCallback(authCallbackToken, { error: true }, options, {
        keepPending: true,
      })
    } catch (err) {
      // Still answer: the error page closes the window, which the client
      // then reports as a canceled login rather than hanging.
      logger.error(err, 'callback.login-failed.publish.error', req.id)
    }
    res.status(status).send(authCallbackErrorHtml())
  } else {
    res
      .status(status)
      .send(
        legacyAuthCallbackHtml(
          { error: true },
          typeof origin === 'string' ? origin : undefined,
        ),
      )
  }
}

/**
 * Answer a failed login with `answerLoginFailed`, from the OAuth state in the
 * session. Resolves to false, leaving the response to the caller, when the
 * session has no state of ours.
 */
export async function sendLoginFailed(
  req: Request,
  res: Response,
  options: CompanionInitOptions,
  status = 400,
): Promise<boolean> {
  const { state } = oAuthState.getGrantDynamicFromRequest(req)
  let decoded: oAuthState.OAuthState | undefined
  try {
    decoded = state ? oAuthState.decodeState(state, options.secret) : undefined
  } catch {
    // Grant stores a `state` passed to /connect as is, so it can be anything.
    return false
  }
  if (!decoded) return false
  await answerLoginFailed(req, res, options, decoded, status)
  return true
}

export default async function callback(
  req: Request,
  res: Response,
): Promise<void> {
  const providerName = req.params['providerName']

  if (typeof providerName !== 'string' || providerName.length === 0) {
    res.sendStatus(400)
    return
  }
  const grantDynamic = oAuthState.getGrantDynamicFromRequest(req)

  const grant = req.session?.grant
  const response = grant?.response
  // One OAuth response mints one token: a repeated callback must not mint another.
  if (grant) delete grant.response
  // Grant passes an error callback's query through as the response, token fields included.
  const accessToken = response?.error ? undefined : response?.access_token
  const refreshToken = response?.refresh_token

  if (!accessToken) {
    logger.debug(
      `Did not receive access token for provider ${providerName}`,
      undefined,
      req.id,
    )
    logger.debug(response, 'callback.oauth.resp', req.id)
    if (!(await sendLoginFailed(req, res, req.companion.options))) {
      res.status(400).send(legacyAuthCallbackHtml({ error: true }, undefined))
    }

    return
  }

  const { providerClass } = req.companion
  if (!providerClass) {
    res.sendStatus(400)
    return
  }

  req.companion.providerUserSession = {
    accessToken,
    refreshToken, // might be undefined for some providers
    ...providerClass.grantDynamicToUserSession({ grantDynamic }),
  }

  logger.debug(
    `Generating auth token for provider ${providerName}. refreshToken: ${refreshToken ? 'yes' : 'no'}`,
    undefined,
    req.id,
  )
  const uppyAuthToken = tokenService.issueAuthToken(
    req,
    res,
    providerName,
    providerClass.authStateExpiry,
  )

  if (!req.companion.buildURL) {
    res.sendStatus(500)
    return
  }
  const sendTokenUrl = req.companion.buildURL(
    `/${providerName}/send-token?uppyAuthToken=${uppyAuthToken}`,
    true,
  )
  // send-token delivers only this token, and only to this session.
  if (grant) grant.pendingAuthToken = uppyAuthToken
  // Save before redirecting, like Grant: express-session sends the headers
  // before its store write finishes, so send-token could miss the token.
  if (typeof req.session?.save === 'function') {
    req.session.save((err) => {
      // send-token may then miss the token; the user can retry the login.
      if (err) logger.error(err, 'callback.session.save.error', req.id)
      res.redirect(sendTokenUrl)
    })
  } else {
    res.redirect(sendTokenUrl)
  }
}
