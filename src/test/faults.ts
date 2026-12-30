import { connect, createServer, type Socket } from 'node:net'

/**
 * - `cut`: connections stay open and nothing arrives, as after a network failure.
 * - `down`: connections are refused and open ones close, as when the server stopped.
 * - `slow`: every message takes this many milliseconds longer.
 */
export type Fault = 'cut' | 'down' | { readonly slow: number }
/** For a host, also an answer with this status and an empty body. */
export type HostFault = Fault | { readonly status: number }

/** Switches for what the app depends on. A fault stays until `clear` or the next one. */
export interface Faults {
  /** Breaks the connection between the app and Postgres. */
  database(fault: Fault): Promise<void>
  /** Applies to `fetch` calls the app makes to this host, e.g. `api.stripe.com`. */
  host(name: string, fault: HostFault): void
  /** Ends every fault. Connections that were cut stay dead; new ones work. */
  clear(): Promise<void>
}

export interface DatabaseProxy {
  readonly url: string
  set(fault: Fault | undefined): Promise<void>
  close(): Promise<void>
}

/** Stands between the app and Postgres, so that the app needs no switch for tests. */
export async function databaseProxy(target: string): Promise<DatabaseProxy> {
  const { hostname, port } = new URL(target)
  let fault: Fault | undefined
  const open = new Set<{ readonly sockets: readonly [Socket, Socket]; dead: boolean }>()

  const server = createServer((client) => {
    const upstream = connect(Number(port || 5432), hostname)
    const connection = { sockets: [client, upstream] as const, dead: fault === 'cut' }
    open.add(connection)

    const forward = (from: Socket, to: Socket) => {
      // One after the other, or a delayed message would be overtaken by the next.
      let last = Promise.resolve()
      from.on('data', (chunk) => {
        last = last.then(async () => {
          if (typeof fault === 'object') await Bun.sleep(fault.slow)
          if (!connection.dead && to.writable) to.write(chunk)
        })
      })
      from.on('error', () => from.destroy())
      from.on('close', () => {
        if (!connection.dead) void last.then(() => to.end())
        if (client.destroyed) open.delete(connection)
      })
    }
    forward(client, upstream)
    forward(upstream, client)
  })
  const listen = (port: number) =>
    new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  await listen(0)

  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('the proxy has no port')
  const { port: ownPort } = address
  const url = new URL(target)
  url.hostname = '127.0.0.1'
  url.port = String(ownPort)

  const destroyAll = () => {
    for (const { sockets } of open) for (const socket of sockets) socket.destroy()
    open.clear()
  }
  return {
    url: url.toString(),
    async set(next) {
      fault = next
      if (fault === 'cut') for (const connection of open) connection.dead = true
      if (fault === 'down') {
        server.close()
        destroyAll()
      } else if (!server.listening) await listen(ownPort)
    },
    close: () =>
      new Promise((resolve) => {
        if (server.listening) server.close(() => resolve())
        else resolve()
        destroyAll()
      }),
  }
}

/** Never answers, but honours the caller's timeout like a real request. */
const silence = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_, reject) => {
    const abort = () => reject(signal?.reason)
    if (signal?.aborted) abort()
    signal?.addEventListener('abort', abort, { once: true })
  })

export interface HostFaults {
  set(host: string, fault: HostFault): void
  clear(): void
}

export function hostFaults(): HostFaults {
  const faults = new Map<string, HostFault>()
  const real = globalThis.fetch

  const faulty = async (...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
    const { url, signal } = input instanceof Request ? input : { url: String(input), signal: null }
    const fault = faults.get(new URL(url).hostname)
    if (fault === undefined) return real(input, init)
    if (fault === 'cut') return silence(init?.signal ?? signal)
    if (fault === 'down') throw new TypeError(`Unable to connect to ${new URL(url).hostname}`)
    if ('status' in fault) return new Response('', { status: fault.status })
    await Promise.race([Bun.sleep(fault.slow), silence(init?.signal ?? signal)])
    return real(input, init)
  }

  return {
    set(host, fault) {
      faults.set(host, fault)
      globalThis.fetch = Object.assign(faulty, { preconnect: real.preconnect })
    },
    clear() {
      if (faults.size === 0) return
      faults.clear()
      globalThis.fetch = real
    },
  }
}
