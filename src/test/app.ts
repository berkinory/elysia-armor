import type { RecordedRequest } from '../failure.ts'
import { requestOf } from '../replay.ts'
import { attack, type AttackOptions, type AttackReport } from './attack.ts'
import { type DatabaseOptions, testDatabase } from './database.ts'
import { databaseProxy, type Faults, hostFaults } from './faults.ts'
import { type Answer, send } from './request.ts'
import { type RoutedApp, routesOf } from './routes.ts'
import type { Params } from './run.ts'

/** What the kit needs from an Elysia app; both 1.4 and 2 have it. */
export interface TestableApp extends RoutedApp {
  readonly server?: { readonly port?: number } | null
  listen(options: { port: number; hostname: string }): unknown
  stop(closeActiveConnections?: boolean): unknown
}

/** A signed-in user of the test app. */
export interface TestUser<Client> {
  readonly name: string
  /** What `signIn` returned, on top of the `headers` every request gets. */
  readonly headers: Headers
  /** What `client` returned, signed in as this user. */
  readonly api: Client
}

/** What `start` returns; anything more you put in it reaches `signIn` and `t.context`. */
export interface Started {
  /** Not listening yet: the kit picks a free port. */
  readonly app: TestableApp
  /** Closes what the app opened, such as its database pool. */
  readonly stop?: () => unknown
}

/** How to build, reach and sign in to your app. */
export interface TestAppOptions<Client, S extends Started> {
  /** Leave out for an app without a database. */
  readonly database?: DatabaseOptions
  /** Builds the app the way production does, on the private database. The url is empty without one. */
  readonly start: (databaseUrl: string) => S | Promise<S>
  /** `(url, headers) => treaty<App>(url, { headers })`; the return type carries your types. */
  readonly client: (url: string, headers: Record<string, string>) => Client
  /** Sent with every request, signed in or not, such as an `origin` the API insists on. */
  readonly headers?: Readonly<Record<string, string>>
  /**
   * Creates the user and returns the headers of a signed-in request. Runs once per name.
   * `attack` signs in `armor-owner`, `armor-stranger` and `armor-clumsy`: give each a
   * workspace of its own, or what they share looks like a leak.
   */
  readonly signIn: (
    name: string,
    context: S & { readonly url: string },
  ) => HeadersInit | Promise<HeadersInit>
}

/** Who sends the request again, and which records it names. */
export interface ReplayOptions<Client> {
  /** Default: nobody signed in. */
  readonly as?: TestUser<Client>
  /** Replaces recorded ids, which exist only where the request failed. */
  readonly params?: Params
}

/** A running copy of your app. Close it in `afterAll`. */
export interface TestApp<Client, S extends Started> {
  /** e.g. `http://127.0.0.1:41233` */
  readonly url: string
  /** Whatever `start` returned. */
  readonly context: S
  /** Client without a session. */
  readonly api: Client
  /** A signed-in user; the same name gives the same user. */
  user(name: string): Promise<TestUser<Client>>
  /** Calls every route as people who should not get in, and with input nobody expects. */
  attack(options: AttackOptions<TestUser<Client>>): Promise<AttackReport>
  /** Breaks what the app depends on. */
  readonly faults: Faults
  /** Sends a recorded failure again; `params` names records that exist here. */
  replay(failure: RecordedRequest, options?: ReplayOptions<Client>): Promise<Answer>
  /** Stops the app, then drops its database. */
  close(): Promise<void>
}

/**
 * Starts the real app on a real port, with its own copy of the migrated database.
 *
 * @example
 * const t = await testApp({
 *   database: { url: process.env.TEST_DATABASE_URL, migrations: './drizzle', migrate },
 *   start: (url) => ({ app: createApp(connect(url)) }),
 *   client: (url, headers) => treaty<App>(url, { headers }),
 *   signIn: async (name) => ({ cookie: await createSession(name) }),
 * })
 * afterAll(t.close)
 */
export async function testApp<Client, S extends Started>(
  options: TestAppOptions<Client, S>,
): Promise<TestApp<Client, S>> {
  const database = options.database && (await testDatabase(options.database))
  const proxy = database && (await databaseProxy(database.url))
  const hosts = hostFaults()
  let context: S | undefined

  const close = async () => {
    hosts.clear()
    // Closed first: a pool may wait for ever on a connection that a fault cut.
    await proxy?.close()
    try {
      await context?.app.stop(true)
      await context?.stop?.()
    } finally {
      await database?.drop()
    }
  }

  try {
    context = await options.start(proxy?.url ?? '')
    await context.app.listen({ port: 0, hostname: '127.0.0.1' })
    const port = context.app.server?.port
    if (!port) throw new Error('the app did not start listening')

    const url = `http://127.0.0.1:${port}`
    const signedIn = { ...context, url }
    const users = new Map<string, Promise<TestUser<Client>>>()

    const signIn = async (name: string): Promise<TestUser<Client>> => {
      const headers = new Headers(options.headers)
      new Headers(await options.signIn(name, signedIn)).forEach((value, key) =>
        headers.set(key, value),
      )
      return { name, headers, api: options.client(url, Object.fromEntries(headers)) }
    }
    const user = (name: string) => {
      const known = users.get(name) ?? signIn(name)
      users.set(name, known)
      return known
    }

    const routes = routesOf(context.app)

    return {
      url,
      context,
      api: options.client(url, options.headers ?? {}),
      user,
      attack: (attackOptions) =>
        attack({ url, routes, user, headers: new Headers(options.headers) }, attackOptions),
      faults: {
        async database(fault) {
          if (!proxy) throw new Error('this app was started without a database')
          await proxy.set(fault)
        },
        host: hosts.set,
        async clear() {
          hosts.clear()
          await proxy?.set(undefined)
        },
      },
      replay: (failure, { as, params } = {}) =>
        send(url, {
          ...requestOf(failure, params),
          headers: as?.headers ?? new Headers(options.headers),
        }),
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}
