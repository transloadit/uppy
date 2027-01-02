import type {
  CreateFolderRequest,
  DeleteItemRequest,
  MoveItemRequest,
  MutatedItem,
} from '@uppy/companion-protocol'
import type { NextFunction, Response } from 'express'
import type { Promisable } from 'type-fest'

import type { CompanionContext, Request } from '../../types/express.js'
import type Provider from '../provider/Provider.js'

import { z } from 'zod'

import { requiredString } from '../helpers/schemas.js'
import withProvider from './with-provider.js'

/** Missing, null or empty mean "the root folder"; anything else must be a string. */
const parentIdField = z
  .string()
  .nullish()
  .transform((value) => value || null)

/**
 * Builds a handler for one provider mutation: validates the body, runs the
 * mutation and maps provider errors to HTTP responses. That a provider is
 * attached and supports mutations is guaranteed by the middleware chain
 * (`hasSessionAndProvider`, `hasMutationProvider`); provider errors are turned
 * into responses by `withProvider`, and logged by the provider itself.
 */
function mutation<S extends z.ZodType>(
  schema: S,
  run: (
    provider: Provider,
    context: {
      companion: CompanionContext
      providerUserSession: CompanionContext['providerUserSession']
    },
    input: z.infer<S>,
  ) => Promisable<unknown>,
) {
  return withProvider(async (req, res, provider) => {
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.sendStatus(400)
      return
    }
    const { companion } = req
    const context = {
      companion,
      providerUserSession: companion.providerUserSession,
    }
    const result = await run(provider, context, parsed.data)
    if (result === undefined) res.sendStatus(204)
    else res.json(result)
  })
}

// Each schema parses into its request type, and each result is its response
// type: both are the wire's, from the protocol package.
const operations = {
  delete: mutation(
    z.object({ id: requiredString }) satisfies z.ZodType<DeleteItemRequest>,
    (provider, context, { id }): Promisable<void> =>
      provider.deleteItem({ ...context, id }),
  ),
  move: mutation(
    z.object({
      id: requiredString,
      destination: requiredString,
    }) satisfies z.ZodType<MoveItemRequest>,
    (provider, context, { id, destination }): Promisable<MutatedItem> =>
      provider.moveItem({ ...context, id, destination }),
  ),
  'create-folder': mutation(
    // folder names, not paths. Only a bound on the work done per request: the
    // storage enforces its own limit (S3: keys of at most 1024 bytes).
    z.object({
      name: requiredString.max(1024),
      parentId: parentIdField,
    }) satisfies z.ZodType<CreateFolderRequest>,
    (provider, context, { name, parentId }): Promisable<MutatedItem> =>
      provider.createFolder({ ...context, parentId, name }),
  ),
}

/**
 * Dispatches `/:providerName/mutate/:operation` to the matching mutation.
 *
 * @experimental Part of the file-management provider API (S3, Transloadit
 * Storage): options, endpoints and methods will change incompatibly, also
 * in minor releases.
 */
export default function mutate(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const operation = req.params['operation']
  const handler =
    typeof operation === 'string' && Object.hasOwn(operations, operation)
      ? operations[operation as keyof typeof operations]
      : undefined
  if (handler == null) {
    res.sendStatus(404)
    return
  }
  void handler(req, res, next)
}
