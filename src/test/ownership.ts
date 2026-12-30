import { paramsOf } from '../path.ts'
import { type Answer, crashed, preview, send, succeeded } from './request.ts'
import type { Route } from './routes.ts'
import { type Attacker, bodyOf, type Params, pathOf, queryOf, type Run } from './run.ts'

/** Shorter ids, such as 1 or 42, turn up in any response by chance. */
const RECOGNISABLE_ID = 8

/**
 * Every way to reach the owner's record: all of its parameters, and each one of them
 * alone inside the stranger's own path, e.g. my workspace with your link.
 */
function borrowed(names: readonly string[], theirs: Params, mine: Params | undefined): Params[] {
  if (!mine) return [theirs]
  const mixes = names
    .filter((name) => theirs[name] !== mine[name])
    .map((name) => ({ ...mine, [name]: theirs[name]! }))
  return [theirs, ...mixes]
}

/**
 * Calls the route as a stranger, without a session, and last as the owner.
 * Returns the owner's ids that are long enough to look for in lists.
 */
export async function checkOwnership<User extends Attacker>(
  run: Run<User>,
  route: Route,
  owner: User,
  stranger: User,
): Promise<string[]> {
  const names = paramsOf(route.path)
  const make = names.length > 0 ? run.record(route) : undefined
  const theirs = (await make?.(owner)) ?? {}
  const missing = names.filter((name) => theirs[name] === undefined)
  if (missing.length > 0) {
    run.report(
      'undeclared',
      route,
      `no record gives ${missing.join(', ')}; add '${route.path}' to records, public or skip`,
    )
    return []
  }
  const mine = names.length > 1 ? await make?.(stranger) : undefined
  const body = bodyOf(run, route, theirs, owner)
  const query = queryOf(run, route)

  const call = (params: Params, headers: Headers) => {
    run.counted()
    return send(run.url, {
      method: route.method,
      path: pathOf(route, params) + query,
      headers,
      body,
    })
  }

  const refusals: Answer[] = []
  let broken = false
  if (names.length > 0) {
    for (const params of borrowed(names, theirs, mine)) {
      const answer = await call(params, stranger.headers)
      if (succeeded(answer) && !run.isEmpty(route, answer.text)) {
        broken = true
        run.report(
          'leak',
          route,
          `another user got ${answer.status} for ${pathOf(route, params)}: ${preview(answer.text)}`,
        )
      } else refusals.push(answer)
    }
  }
  const anonymous = await call(theirs, run.headers)
  if (succeeded(anonymous)) {
    broken = true
    run.report(
      'open',
      route,
      `answered ${anonymous.status} without a session: ${preview(anonymous.text)}`,
    )
  } else refusals.push(anonymous)

  // The same request must work for its owner; otherwise a refusal may only be a bad request.
  const own = await call(theirs, owner.headers)
  const inconclusive = refusals.find(
    (answer) => crashed(answer) || answer.status === 429 || answer.status === 503,
  )
  // A request that got through may have used up the record, so the owner's says nothing then.
  if (broken) return []
  if (inconclusive || !succeeded(own)) {
    const { status, text } = inconclusive ?? own
    const who = inconclusive ? 'a refused request' : 'the owner'
    run.report('unproven', route, `${who} got ${status || 'no answer'}: ${preview(text)}`)
  } else run.proved()

  return names.map((name) => String(theirs[name])).filter((id) => id.length >= RECOGNISABLE_ID)
}

/** Lists take no parameter to swap, so look for the owner's ids in what the stranger sees. */
export async function checkLists<User extends Attacker>(
  run: Run<User>,
  route: Route,
  stranger: User,
  ownedIds: ReadonlySet<string>,
): Promise<void> {
  if (route.method !== 'GET' || run.isPublic(route) || paramsOf(route.path).length > 0) return
  run.counted()
  const answer = await send(run.url, {
    method: 'GET',
    path: route.path + queryOf(run, route),
    headers: stranger.headers,
  })
  const found = [...ownedIds].find((id) => answer.text.includes(id))
  if (succeeded(answer) && found) run.report('leak', route, `another user's list contains ${found}`)
}
