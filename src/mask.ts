const SENSITIVE_KEY =
  /pass|secret|token|auth|cookie|session|signature|key|card|iban|cvv|otp|email|phone|gsm|mobile|tel$|name|address|birth|tckn/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Still an id to a schema or a uuid column, but nobody's. */
const SOME_UUID = '99999999-9999-4999-8999-999999999999'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/
/** Enum members, slugs and other words a route may branch on. */
const IDENTIFIER = /^[a-z][a-z0-9_-]{0,31}$/
const PLAIN_KEY = /^[\w.$-]{1,64}$/
const EMAIL = /[^\s"'(),;<>]+@[^\s"'(),;<>]+/g
/** Shorter values are too common in a message to replace without garbling it. */
const TRACEABLE = 3
/** From nine digits on, a number may be a phone, an account or an identity number. */
const TELLING_NUMBER = 1e8

/**
 * Keeps the shape of a text and drops what it says: `Ada1@x.io` becomes `Xxx9@x.xx`.
 * Control characters, punctuation and length stay, because those are what break things.
 */
export function maskText(text: string): string {
  return (
    text
      .replace(/\p{Extended_Pictographic}/gu, '😀')
      // oxlint-disable-next-line no-control-regex -- the range is all of ASCII
      .replace(/[^\x00-\x7f]/gu, (char) => (/\p{L}/u.test(char) ? 'ş' : char))
      .replace(/[a-z]/g, 'x')
      .replace(/[A-Z]/g, 'X')
      .replace(/\d/g, '9')
  )
}

/** Nines, so that a number too large for a column stays too large. */
const maskNumber = (value: number) =>
  Number.isSafeInteger(value) ? Number(maskText(String(value))) : value

const isHarmless = (text: string) => UUID.test(text) || ISO_DATE.test(text) || IDENTIFIER.test(text)

const maskString = (text: string, words: ReadonlySet<string> | undefined) => {
  if (!words) return isHarmless(text) ? text : maskText(text)
  if (UUID.test(text)) return SOME_UUID
  return words.has(text) || ISO_DATE.test(text) ? text : maskText(text)
}

/**
 * A copy that is safe to log: same structure, no secrets and no personal data.
 * Without `words`, short lowercase words and ids stay. With them only those words do.
 */
export function mask(value: unknown, key = '', words?: ReadonlySet<string>): unknown {
  const sensitive = SENSITIVE_KEY.test(key)
  if (typeof value === 'string') return sensitive ? maskText(value) : maskString(value, words)
  if (typeof value === 'number')
    return sensitive || Math.abs(value) >= TELLING_NUMBER ? maskNumber(value) : value
  if (typeof value === 'bigint') return sensitive ? '0' : String(value)
  if (Array.isArray(value)) return value.map((item) => mask(item, key, words))
  if (value instanceof Date) return value.toJSON()
  if (typeof value !== 'object' || value === null) return value

  // Elysia's params and query have no constructor at all.
  const { constructor } = value as { constructor?: unknown }
  if (typeof constructor === 'function' && constructor !== Object) return `[${constructor.name}]`
  return Object.fromEntries(
    Object.entries(value).map(([name, field]) => [
      (words ? words.has(name) : PLAIN_KEY.test(name)) ? name : maskText(name),
      mask(field, sensitive ? key : name, words),
    ]),
  )
}

function* texts(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (typeof value === 'object' && value !== null)
    for (const item of Object.values(value)) yield* texts(item)
}

/** Drivers repeat the values they were given in their messages, and Drizzle lists all of them. */
export function maskMessage(message: string, request: unknown): string {
  let safe = message.split('\nparams:')[0]!
  const values = [...texts(request)].filter((text) => text.length >= TRACEABLE && !isHarmless(text))
  // The longest first: a value may contain a shorter one.
  for (const text of values.sort((a, b) => b.length - a.length))
    safe = safe.replaceAll(text, () => maskText(text))
  return safe.replace(EMAIL, maskText)
}
