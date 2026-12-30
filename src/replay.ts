import type { Failure, RecordedRequest } from './failure.ts'
import { isRecord } from './object.ts'
import { fillPath } from './path.ts'

/** A request from a log; `error` is there when `armor()` wrote it. */
export type FoundFailure = RecordedRequest & Partial<Pick<Failure, 'error'>>

const isRecorded = (value: unknown): value is FoundFailure =>
  isRecord(value) &&
  typeof value['requestId'] === 'string' &&
  typeof value['method'] === 'string' &&
  typeof value['route'] === 'string' &&
  isRecord(value['params']) &&
  isRecord(value['query'])

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Loggers nest what they are given, and some turn it into text first. */
function search(value: unknown, requestId: string): FoundFailure | undefined {
  if (isRecorded(value) && value.requestId === requestId) return value
  if (typeof value === 'string')
    return value.includes(requestId) ? search(parse(value), requestId) : undefined
  if (typeof value !== 'object' || value === null) return undefined
  for (const item of Object.values(value)) {
    const found = search(item, requestId)
    if (found) return found
  }
  return undefined
}

/**
 * Finds a recorded request in log lines, however deep the logger nested it. What stands
 * before the JSON of a line, such as a container name, is ignored.
 */
export function findFailure(log: string, requestId: string): FoundFailure | undefined {
  for (const line of log.split('\n')) {
    if (!line.includes(requestId)) continue
    const found = search(parse(line.slice(line.indexOf('{'))), requestId)
    if (found) return found
  }
  return undefined
}

/** What to send. */
export interface ReplayedRequest {
  readonly method: string
  readonly path: string
  readonly body?: string
}

/** The request again. `params` replaces ids that exist only where it failed. */
export function requestOf(
  failure: RecordedRequest,
  params: Readonly<Record<string, string | number>> = {},
): ReplayedRequest {
  const values = { ...failure.params, ...params }
  const path = fillPath(failure.route, (name) => String(values[name] ?? ''))
  const query = new URLSearchParams(
    Object.entries(failure.query).flatMap(([key, value]) =>
      (Array.isArray(value) ? value : [value]).map((item) => [key, String(item)]),
    ),
  )
  return {
    method: failure.method,
    path: query.size > 0 ? `${path}?${query}` : path,
    ...(failure.body !== undefined && { body: JSON.stringify(failure.body) }),
  }
}
