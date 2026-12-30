import { mask, maskMessage, maskText } from './mask.ts'
import { isRecord } from './object.ts'

/** An error without the personal data its message may have held. */
export interface FailedError {
  readonly name: string
  readonly message: string
  readonly code?: string
  /** Call sites only, at most 12; the message is above. */
  readonly stack?: readonly string[]
  readonly cause?: FailedError
}

/** Enough of a request to send it again, and safe to log. */
export interface RecordedRequest {
  readonly requestId: string
  /** When it was recorded, as an ISO date. */
  readonly at: string
  readonly method: string
  /** The path as the app declares it, e.g. `/links/:id`. */
  readonly route: string
  readonly params: Readonly<Record<string, unknown>>
  readonly query: Readonly<Record<string, unknown>>
  readonly body?: unknown
  /** The body was left out, because its record would have been this many characters. */
  readonly bodyOmitted?: number
}

/** A request that failed unexpectedly, and why. */
export interface Failure extends RecordedRequest {
  readonly error: FailedError
}

/** The request as Elysia's context holds it; nothing in it has to be safe to log. */
export interface FailedRequest {
  readonly requestId: string
  readonly method: string
  /** The path as the app declares it, e.g. `/links/:id`. */
  readonly route: string
  readonly params: unknown
  readonly query: unknown
  readonly body: unknown
}

const BODY_LIMIT = 16_384
const STACK_LINES = 12
const CAUSES = 3
const CALL_SITE = /^at .*:\d+:\d+\)?$/

const maskedObject = (value: unknown, words: ReadonlySet<string> | undefined) => {
  const masked = mask(value, '', words)
  return isRecord(masked) ? masked : {}
}

/** `request` is undefined when its values are too many to look for; then the whole message is masked. */
const safeMessage = (message: string, request: readonly unknown[] | undefined) =>
  request ? maskMessage(message, request) : maskText(message.slice(0, 1_000))

/** The message comes first in a stack, and a line of what a user wrote may start with "at " too. */
function callSites({ stack = '', message }: Error): string[] {
  const start = stack.indexOf(message)
  return stack
    .slice(start < 0 ? 0 : start + message.length)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => CALL_SITE.test(line))
    .slice(0, STACK_LINES)
}

function describeError(
  error: unknown,
  request: readonly unknown[] | undefined,
  causes = CAUSES,
): FailedError {
  if (!(error instanceof Error))
    return { name: 'NotAnError', message: safeMessage(String(error), request) }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined
  const stack = callSites(error)
  return {
    name: error.name,
    message: safeMessage(error.message, request),
    ...(code && { code }),
    ...(stack.length > 0 && { stack }),
    ...(error.cause !== undefined &&
      causes > 0 && { cause: describeError(error.cause, request, causes - 1) }),
  }
}

/** Before masking: whoever makes a route fail must not also keep the process busy. */
function sizeOf(body: unknown): number {
  try {
    return JSON.stringify(body)?.length ?? 0
  } catch {
    return 0 // not from JSON, so not large: a schema turned it into dates or bigints
  }
}

/**
 * Records a request for an app that logs its errors itself; `armor()` does it for you.
 *
 * @param words Give `wordsOf(app)` to keep nothing the app's schemas do not declare.
 *   Without it, ids and short lowercase words stay readable.
 * @example
 * const words = wordsOf(app)
 * log.error({ replay: JSON.stringify(describeRequest(failedRequest, words)) })
 */
export function describeRequest(
  request: FailedRequest,
  words?: ReadonlySet<string>,
): RecordedRequest {
  const { requestId, method, route, params, query } = request
  const size = sizeOf(request.body)
  const omitted = size > BODY_LIMIT
  const body = omitted ? undefined : mask(request.body, '', words)
  const names = words && new Set([...words, ...Object.keys(params ?? {})])
  return {
    requestId,
    at: new Date().toISOString(),
    method,
    route,
    params: maskedObject(params, names),
    query: maskedObject(query, words),
    ...(omitted ? { bodyOmitted: size } : body !== undefined && { body }),
  }
}

/** The request and the error that ended it, both safe to log. */
export function describeFailure(error: unknown, request: FailedRequest): Failure {
  const recorded = describeRequest(request)
  const { params, query, body } = request
  const values = recorded.bodyOmitted ? undefined : [params, query, body]
  return { ...recorded, error: describeError(error, values) }
}
