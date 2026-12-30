import { fillPath } from '../path.ts'
import { nameOf, type Route } from './routes.ts'
import { sample } from './sample.ts'

/** Path parameters by name, e.g. `{ workspace: 'acme', id: 7 }`. */
export type Params = Readonly<Record<string, string | number>>

/** A signed-in user, as far as the attack is concerned. */
export interface Attacker {
  readonly name: string
  readonly headers: Headers
}

/** Something the attack found, or could not check. */
export interface Finding {
  /**
   * - `leak`: someone else's record came back or was changed.
   * - `open`: works without a session, but is not listed as public.
   * - `crash`: a 5xx, a closed connection or no answer. A 503 is a refusal, not a crash.
   * - `undeclared`: the attack cannot call it: `records` has no way to make its parameter, or it
   *   is a WebSocket.
   * - `unproven`: the owner's own request failed too, so the refusal proves nothing.
   */
  readonly kind: 'leak' | 'open' | 'crash' | 'undeclared' | 'unproven'
  /** The method and the path as declared, e.g. `GET /links/:id`. */
  readonly route: string
  readonly detail: string
}

/** What the checks share while one attack runs. */
export interface Run<User> {
  readonly url: string
  readonly headers: Headers
  report(kind: Finding['kind'], route: Route, detail: string): void
  counted(): void
  proved(): void
  body(route: Route, params: Params, user: User): unknown
  query(route: Route): Readonly<Record<string, unknown>>
  isEmpty(route: Route, text: string): boolean
  isPublic(route: Route): boolean
  record(route: Route): ((owner: User) => Params | Promise<Params>) | undefined
}

export const pathOf = (route: Route, params: Params): string =>
  fillPath(route.path, (name) => {
    const value = params[name]
    if (value === undefined) throw new Error(`the record for ${nameOf(route)} has no "${name}"`)
    return String(value)
  })

export function queryOf<User>(run: Run<User>, route: Route): string {
  const entries = Object.entries(run.query(route)).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).map((item) => [key, String(item)]),
  )
  return entries.length === 0 ? '' : `?${new URLSearchParams(entries)}`
}

export function bodyOf<User>(
  run: Run<User>,
  route: Route,
  params: Params,
  user: User,
): string | undefined {
  const body = run.body(route, params, user) ?? (route.takesBody ? sample(route.body) : undefined)
  return body === undefined ? undefined : JSON.stringify(body)
}
