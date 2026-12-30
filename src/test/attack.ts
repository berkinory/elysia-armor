import { checkCrashes } from './crash.ts'
import { checkLists, checkOwnership } from './ownership.ts'
import { nameOf, type Route } from './routes.ts'
import type { Attacker, Finding, Params, Run } from './run.ts'
import { sample } from './sample.ts'

/** What the attack cannot find out from the routes alone. Paths are written as the app declares them. */
export interface AttackOptions<User> {
  /**
   * How to make a record, by the path that addresses it. `'/links/:id'` also covers
   * `/links/:id/stats`. The user it is made for owns it; return every path parameter,
   * and what a `*` stands for under the name `*`. It runs once per route, so that a
   * deleted record does not spoil the next check.
   */
  readonly records?: Readonly<Record<string, (owner: User) => Params | Promise<Params>>>
  /** Paths anyone may call. Odd input is still sent to them. A trailing `*` matches the rest. */
  readonly public?: readonly string[]
  /** Paths never called, such as sign-out or a paid third party. A trailing `*` matches the rest. */
  readonly skip?: readonly string[]
  /** Bodies the generator cannot guess, by `'POST /links'`. A function gets the record and its owner. */
  readonly bodies?: Readonly<Record<string, unknown>>
  /** Query values the generator cannot guess, by `'GET /links'`; `'*'` fills a required field of that name on any route. */
  readonly queries?: Readonly<Record<string, Readonly<Record<string, string | readonly string[]>>>>
  /**
   * Routes that answer an unknown id with 200 and nothing in it, by `'GET /shops/:shop/visits/:id'`.
   * Say when an answer holds nothing; a stranger who gets one was refused.
   */
  readonly empty?: Readonly<Record<string, (text: string) => boolean>>
}

type BodyOf<User> = (params: Params, owner: User) => unknown

/** What came out. `expect(report.findings).toEqual([])` is the whole assertion most apps need. */
export interface AttackReport {
  readonly findings: readonly Finding[]
  /** How many routes were attacked; skipped ones do not count. */
  readonly routes: number
  /** Routes that refused everyone but the owner, and worked for the owner. */
  readonly proven: number
  readonly requests: number
}

/** A running app to attack, when `testApp` did not start it. */
export interface Target<User> {
  readonly url: string
  /** From `routesOf(app)`. */
  readonly routes: readonly Route[]
  /** What a request without a session still carries. */
  readonly headers: Headers
  /** Signs in `armor-owner`, `armor-stranger` and `armor-clumsy`, who must not share anything. */
  user(name: string): Promise<User>
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])

const matches = (path: string, patterns: readonly string[] = []) =>
  patterns.some((pattern) =>
    pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern,
  )

const deleteOrder = ({ method, path }: Route) =>
  method === 'DELETE' ? 1 / path.split('/').length : 0

/** The record whose path is the longest one that contains the route. */
function recordFor<User>(path: string, records: AttackOptions<User>['records'] = {}) {
  const owner = Object.keys(records)
    .filter((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    .sort((a, b) => b.length - a.length)[0]
  return owner === undefined ? undefined : records[owner]
}

function queryFor<User>(route: Route, queries: AttackOptions<User>['queries'] = {}) {
  const required = new Set(route.query?.required)
  const shared = Object.entries(queries['*'] ?? {}).filter(([name]) => required.has(name))
  const guessed = sample(route.query)
  return {
    ...(typeof guessed === 'object' ? guessed : undefined),
    ...Object.fromEntries(shared),
    ...queries[nameOf(route)],
  }
}

/**
 * Calls every route as a stranger, without a session, as the owner, and with odd input.
 * `testApp` does this for you as `t.attack()`; use it directly for an app that runs already.
 *
 * It creates, changes and deletes records: never point it at data you want to keep.
 *
 * @throws When `bodies`, `queries` or `empty` names a route the app does not have.
 * @example
 * const report = await attack(
 *   { url, routes: routesOf(app), headers: new Headers(), user: signIn },
 *   { records: { '/links/:id': createLink }, public: ['/health'] },
 * )
 */
export async function attack<User extends Attacker>(
  target: Target<User>,
  options: AttackOptions<User>,
): Promise<AttackReport> {
  const findings: Finding[] = []
  let requests = 0
  let proven = 0
  const known = new Set(target.routes.map(nameOf))
  for (const name of Object.keys({ ...options.bodies, ...options.queries, ...options.empty }))
    if (name !== '*' && !known.has(name)) throw new Error(`the app has no route ${name}`)

  const wanted = target.routes.filter(({ path }) => !matches(path, options.skip))
  const routes = wanted
    .filter(({ method }) => METHODS.has(method))
    // A deleted workspace takes its records with it: deletes go last, the outermost at the very end.
    .sort((a, b) => deleteOrder(a) - deleteOrder(b))
  const [owner, stranger, clumsy] = await Promise.all([
    target.user('armor-owner'),
    target.user('armor-stranger'),
    target.user('armor-clumsy'),
  ])

  const run: Run<User> = {
    url: target.url,
    headers: target.headers,
    report: (kind, route, detail) => void findings.push({ kind, route: nameOf(route), detail }),
    counted: () => void (requests += 1),
    proved: () => void (proven += 1),
    body: (route, params, user) => {
      const body = options.bodies?.[nameOf(route)]
      return typeof body === 'function' ? (body as BodyOf<User>)(params, user) : body
    },
    query: (route) => queryFor(route, options.queries),
    isEmpty: (route, text) => options.empty?.[nameOf(route)]?.(text) ?? false,
    isPublic: (route) => matches(route.path, options.public),
    record: (route) => recordFor(route.path, options.records),
  }

  for (const route of wanted)
    if (route.method === 'WS' && !run.isPublic(route))
      run.report('undeclared', route, `the attack opens no WebSocket; test it, and add it to skip`)

  const ownedIds = new Set<string>()
  for (const route of routes) {
    if (run.isPublic(route)) continue
    for (const id of await checkOwnership(run, route, owner, stranger)) ownedIds.add(id)
  }
  for (const route of routes) await checkLists(run, route, stranger, ownedIds)
  // Last, because odd input may leave odd data behind.
  for (const route of routes) await checkCrashes(run, route, clumsy)

  return { findings, routes: routes.length, proven, requests }
}
