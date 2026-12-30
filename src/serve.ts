import { logLine } from './log.ts'

/** What `serve` needs from an Elysia app; both 1.4 and 2 have it. */
export interface ServedApp {
  readonly routes: readonly { readonly path: string }[]
  get(path: string, handler: () => unknown): unknown
  listen(options: Record<string, unknown> & { port: number }): unknown
  stop(closeActiveConnections?: boolean): unknown
}

/** Where to listen, and what to do on the way out. */
export interface ServeOptions {
  readonly port: number
  /** More options for `listen`, such as `maxRequestBodySize`. */
  readonly listen?: Readonly<Record<string, unknown>>
  /**
   * Asks the database for something small, e.g. `select 1`. When it stops answering, three
   * times in a row, the process ends so that a fresh one can connect: after a network cut a
   * driver may wait on dead connections for a minute. A database that is merely down does
   * not end the process. Give it a connection of its own: through the app's pool, a busy
   * hour would look like a dead database.
   */
  readonly ping?: () => Promise<unknown>
  /** Runs first on shutdown. End endless streams here, or they hold the exit for 20 seconds. */
  readonly onStop?: () => unknown
  /** Runs after the last request: close pools, flush logs. */
  readonly close?: () => unknown
}

const DRAIN_MS = 20_000
const EXIT_MS = 25_000
const PING_EVERY_MS = 2_000
const PING_PATIENCE_MS = 3_000
const PING_MISSES = 3

/** Resolves once `ping` hangs `PING_MISSES` times in a row, having answered at least once. */
async function hangs(ping: () => Promise<unknown>): Promise<void> {
  let answered = false
  let misses = 0
  while (misses < PING_MISSES) {
    await Bun.sleep(PING_EVERY_MS)
    const answer = await Promise.race([
      Promise.try(ping).then(
        () => 'ok' as const,
        // Refused, not stuck: the driver connects again by itself.
        () => 'refused' as const,
      ),
      Bun.sleep(PING_PATIENCE_MS).then(() => 'silent' as const),
    ])
    answered ||= answer === 'ok'
    // Without a first answer a restart changes nothing, and would only loop.
    misses = answer === 'silent' && answered ? misses + 1 : 0
  }
}

/**
 * Starts the app with `/health`, and with an exit that lets running requests finish.
 *
 * It owns the process: SIGTERM and SIGINT end it, with code 1 when a step failed or the
 * database stopped answering. Running requests get 20 seconds, the whole exit 25.
 *
 * @example
 * serve(createApp(db), { port: 3000, close: () => db.$client.end() })
 */
export function serve(app: ServedApp, options: ServeOptions): void {
  let stopping = false

  const stop = async (reason: string, code: number) => {
    if (stopping) return
    stopping = true
    logLine('info', `stopping: ${reason}`)
    setTimeout(() => process.exit(1), EXIT_MS).unref()
    let failed = false
    const attempt = async (what: string, step: (() => unknown) | undefined) => {
      try {
        await step?.()
      } catch (error) {
        failed = true
        logLine('error', `${what} failed`, { reason: String(error) })
      }
    }
    await attempt('onStop', options.onStop)
    await Promise.race([attempt('stop', () => app.stop()), Bun.sleep(DRAIN_MS)])
    await attempt('close', options.close)
    process.exit(failed ? 1 : code)
  }

  // The process alone answers: a database blip must not take every container out of the proxy.
  if (!app.routes.some(({ path }) => path === '/health'))
    app.get('/health', () => ({ status: 'ok' }))
  app.listen({ ...options.listen, port: options.port })

  process.on('SIGTERM', () => void stop('SIGTERM', 0))
  process.on('SIGINT', () => void stop('SIGINT', 0))
  if (options.ping) void hangs(options.ping).then(() => stop('the database does not answer', 1))
}
