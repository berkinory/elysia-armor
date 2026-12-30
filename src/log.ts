/** The default when the app gives no logger: one JSON line, which any collector can read. */
export function logLine(level: 'info' | 'error', message: string, fields: object = {}): void {
  process.stderr.write(`${JSON.stringify({ level, message, ...fields })}\n`)
}
