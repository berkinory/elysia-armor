import {
  Elysia,
  ElysiaError,
  HTTPError,
  InternalServerError,
  problem,
  ValidationError,
} from 'elysia'
import { logLine } from './log.ts'
import { describeFailure, type Failure } from './failure.ts'

/** An error no part of the app declared. */
export interface UnexpectedError {
  /** The error as it was thrown. Its message may hold personal data; `failure` does not. */
  readonly error: unknown
  /** Log this: `elysia-armor replay` sends it again. */
  readonly failure: Failure
}

/** What `armor()` does with what it catches. */
export interface ArmorOptions {
  /**
   * Called for every error the app did not declare. Default: one JSON line on stderr.
   * An error your own `onError` answers is reported too, unless that `onError` comes first.
   */
  readonly onUnexpected?: (event: UnexpectedError) => void
}

const REQUEST_ID = 'x-request-id'
const USABLE_ID = /^[\w-]{8,64}$/

const logUnexpected = ({ failure }: UnexpectedError) =>
  logLine('error', 'unexpected error', { failure })

/** One message per field, without the submitted values. */
function fieldMessages(error: ValidationError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.all) fields[issue.path || 'root'] ??= String(issue.message)
  return fields
}

/**
 * Closes the gaps Elysia 2 leaves in its own error handling:
 * a request id on every response, every invalid field in production, and no
 * message or status from a library error that happens to carry a `status`.
 *
 * Elysia 2 only; the rest of the package also works with 1.4.
 *
 * @example
 * new Elysia().use(
 *   armor({ onUnexpected: ({ failure }) => log.error('unexpected error', { failure }) }),
 * )
 */
export function armor({ onUnexpected = logUnexpected }: ArmorOptions = {}) {
  return new Elysia({ name: 'elysia-armor' })
    .onRequest(({ request, set }) => {
      const given = request.headers.get(REQUEST_ID)
      set.headers[REQUEST_ID] =
        given && USABLE_ID.test(given) ? given : `req_${crypto.randomUUID()}`
    })
    .onError('global', ({ error, request, route, params, query, body, set }) => {
      if (error instanceof ValidationError && error.status === 422) {
        // A message the schema's author wrote is already the answer.
        if (error.customError !== undefined) return
        return problem(422, {
          type: 'validation',
          code: 'validation',
          on: error.type,
          fields: fieldMessages(error),
        })
      }

      const declared =
        error instanceof HTTPError || (error instanceof ElysiaError && error.status !== 500)
      if (declared) return

      const requestId = String(set.headers[REQUEST_ID])
      const { method } = request
      try {
        const failed = { requestId, method, route: route ?? '(none)', params, query, body }
        onUnexpected({ error, failure: describeFailure(error, failed) })
      } catch (reporting) {
        // Must not replace the answer the app has for this error.
        logLine('error', 'could not report an error', { requestId, reason: String(reporting) })
      }
      // Elysia sends any error that has a `status` as it is, message included,
      // so an SDK's 401 would become our 401 with the SDK's words in it.
      if (error instanceof Error && !(error instanceof ElysiaError) && 'status' in error)
        return new InternalServerError()
      return
    })
}
