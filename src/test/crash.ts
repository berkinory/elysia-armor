import { isRecord } from '../object.ts'
import { paramsOf } from '../path.ts'
import { type Odd, oddValues } from './odd.ts'
import { type Call, crashed, preview, send } from './request.ts'
import type { Route } from './routes.ts'
import { type Attacker, bodyOf, pathOf, queryOf, type Run } from './run.ts'

const ODD_SEGMENTS = [
  '%00',
  'armor%00',
  '%ff',
  '%',
  '-1',
  '99999999999999999999',
  "a'b",
  'x'.repeat(3_000),
]
const ODD_BODIES = ['', '{', 'null', '[]', '"text"', '{"__proto__":{"admin":true}}']

interface Attempt extends Call {
  readonly what: string
}

const labelled = (part: string, { at, leaf }: Odd) =>
  `${at ? `${part} ${at}` : part} = ${preview(JSON.stringify(leaf), 24)}`

function* attempts(
  route: Route,
  path: string,
  query: string,
  body: string | undefined,
): Generator<Attempt> {
  const { method } = route
  const segments = path.split('/')

  for (const [position, segment] of route.path.split('/').entries())
    for (const name of paramsOf(segment))
      for (const odd of ODD_SEGMENTS)
        yield {
          what: `${name} = ${preview(odd, 24)}`,
          method,
          path: segments.with(position, odd).join('/') + query,
          body,
        }

  if (route.query)
    for (const odd of oddValues(route.query, Object.fromEntries(new URLSearchParams(query)))) {
      if (!isRecord(odd.value)) continue
      const fields = Object.entries(odd.value).map(([key, value]) => [key, String(value)])
      yield {
        what: labelled('query', odd),
        method,
        path: `${path}?${new URLSearchParams(fields)}`,
        body,
      }
    }

  if (method === 'GET') return
  for (const odd of ODD_BODIES)
    yield { what: `body = ${odd || '(empty)'}`, method, path: path + query, body: odd }
  if (route.body && body !== undefined)
    for (const odd of oddValues(route.body, JSON.parse(body)))
      yield {
        what: labelled('body', odd),
        method,
        path: path + query,
        body: JSON.stringify(odd.value),
      }
}

/** Sends input the route's author did not think of; anything but a clean refusal is a finding. */
export async function checkCrashes<User extends Attacker>(
  run: Run<User>,
  route: Route,
  user: User,
): Promise<void> {
  const make = run.record(route)
  const named = paramsOf(route.path)
  // Undeclared routes are reported already, but a made-up id can still crash them.
  const madeUp = Object.fromEntries(named.map((name) => [name, 'armor']))
  const params = { ...madeUp, ...(await make?.(user)) }
  const path = pathOf(route, params)

  // One finding per answer: ten inputs that end in the same 500 are one thing to fix.
  const crashes = new Map<number, { readonly inputs: string[]; readonly text: string }>()
  let limited = false
  for (const { what, ...call } of attempts(
    route,
    path,
    queryOf(run, route),
    bodyOf(run, route, params, user),
  )) {
    run.counted()
    const answer = await send(run.url, { ...call, headers: user.headers })
    limited ||= answer.status === 429
    if (!crashed(answer)) continue
    const same = crashes.get(answer.status) ?? { inputs: [], text: preview(answer.text) }
    same.inputs.push(what)
    crashes.set(answer.status, same)
  }
  for (const [status, { inputs, text }] of crashes)
    run.report('crash', route, `${status || 'no answer'} for ${inputs.join('; ')}: ${text}`)
  if (limited)
    run.report(
      'unproven',
      route,
      'odd input was rate limited (429); turn the limiter off in the test app',
    )
}
