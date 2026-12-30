export interface Call {
  readonly method: string
  readonly path: string
  readonly headers?: Headers | undefined
  /** Sent as it is; the content type says JSON. */
  readonly body?: string | undefined
}

/** A response, read to its end. */
export interface Answer {
  /** 0 when the server closed the connection or did not answer in time. */
  readonly status: number
  readonly text: string
}

const PATIENCE_MS = 5_000

export const succeeded = ({ status }: Answer) => status >= 200 && status < 400
export const crashed = ({ status }: Answer) => status === 0 || (status >= 500 && status !== 503)

export async function send(url: string, call: Call): Promise<Answer> {
  const headers = new Headers(call.headers)
  if (call.body !== undefined) headers.set('content-type', 'application/json')
  try {
    const response = await fetch(url + call.path, {
      method: call.method,
      headers,
      ...(call.body !== undefined && { body: call.body }),
      redirect: 'manual',
      signal: AbortSignal.timeout(PATIENCE_MS),
    })
    // A stream has no end to wait for; its status is the answer.
    if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
      await response.body?.cancel()
      return { status: response.status, text: '' }
    }
    return { status: response.status, text: await response.text() }
  } catch (error) {
    return { status: 0, text: error instanceof Error ? error.message : String(error) }
  }
}

export const preview = (text: string, length = 160) =>
  text.length > length ? `${text.slice(0, length)}... (${text.length} characters)` : text
