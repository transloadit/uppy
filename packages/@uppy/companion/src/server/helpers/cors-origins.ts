import type { CorsOptions } from 'cors'

import { promisify } from 'node:util'

/**
 * Derived from `cors` npm package.
 * @see https://github.com/expressjs/cors/blob/791983ebc0407115bc8ae8e64830d440da995938/lib/index.js#L19-L34
 */
export function isOriginAllowed(
  origin: string,
  allowedOrigins: CorsOptions['origin'],
): boolean {
  if (Array.isArray(allowedOrigins)) {
    return allowedOrigins.some((allowedOrigin) =>
      isOriginAllowed(origin, allowedOrigin),
    )
  }
  if (typeof allowedOrigins === 'string') {
    return origin === allowedOrigins
  }
  if (allowedOrigins instanceof RegExp) {
    return allowedOrigins.test(origin)
  }
  return !!allowedOrigins
}

/** Whether `corsOrigins`, a static value or a function, allows `origin`. */
export async function corsAllows(
  origin: string,
  corsOrigins: CorsOptions['origin'],
): Promise<boolean> {
  // A function answers like a static corsOrigins would (true, a list, a
  // RegExp...), not with the origin itself.
  return isOriginAllowed(
    origin,
    typeof corsOrigins === 'function'
      ? await promisify(corsOrigins)(origin)
      : corsOrigins,
  )
}
