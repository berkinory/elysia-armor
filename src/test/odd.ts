import { isRecord } from '../object.ts'
import { sample, type Schema } from './sample.ts'

/** A whole value with one odd leaf in it. */
export interface Odd {
  /** Where the leaf sits, e.g. `steps.0.name`; empty when it is the value itself. */
  readonly at: string
  readonly leaf: unknown
  readonly value: unknown
}

/** Postgres refuses the first in any text and the second in jsonb. */
const BROKEN = ['\u0000', '\ud800']

const within = (at: string, key: string) => (at ? `${at}.${key}` : key)

/** Which branch of a union a value belongs to: it has the fields, and the constants agree. */
const belongsTo = (
  { properties = {}, required = [] }: Schema,
  value: unknown,
): value is Record<string, unknown> =>
  isRecord(value) &&
  required.every((key) => {
    const constant = properties[key]?.const
    return key in value && (constant === undefined || constant === value[key])
  })

/** What a record holds under names the schema does not list. */
const anyFieldOf = ({ patternProperties = {}, additionalProperties }: Schema) =>
  Object.values(patternProperties)[0] ??
  (typeof additionalProperties === 'object' ? additionalProperties : undefined)

function leavesOf(schema: Schema, valid: unknown): readonly unknown[] {
  if (schema.const !== undefined || schema.enum) return [null]
  switch (schema.type) {
    case 'string': {
      const text = typeof valid === 'string' ? valid : String(sample(schema))
      // Inside a valid value, so that a minimum length does not stop them.
      return [...BROKEN.map((odd) => text + odd), 'x'.repeat(20_000), '']
    }
    case 'integer':
    case 'number':
      return [2 ** 31, -(2 ** 31) - 1, 1e21, 0.5, -1]
    case undefined: // anything goes, and most of it ends up in a jsonb column
      return [null, ...BROKEN]
    default:
      return [null]
  }
}

/**
 * Values that pass most schemas and then break what is behind them, one odd leaf at a time
 * and however deep it sits. `valid` is a value that works; the rest of it stays as it is.
 */
export function* oddValues(schema: Schema, valid: unknown, at = ''): Generator<Odd> {
  if (schema.anyOf) {
    for (const branch of schema.anyOf) yield* oddValues(branch, valid, at)
  } else if (schema.allOf) {
    const whole = valid ?? sample(schema)
    for (const part of schema.allOf) yield* oddValues(part, whole, at)
  } else if (schema.type === 'array') {
    const items: readonly unknown[] = Array.isArray(valid) ? valid : []
    yield { at, leaf: [], value: [] }
    for (const odd of oddValues(schema.items ?? {}, items[0], within(at, '0')))
      yield { ...odd, value: [odd.value, ...items.slice(1)] }
  } else if (schema.type === 'object') {
    yield { at, leaf: null, value: null }
    yield* oddFields(schema, valid, at)
  } else {
    for (const leaf of leavesOf(schema, valid)) yield { at, leaf, value: leaf }
  }
}

function* oddFields(schema: Schema, valid: unknown, at: string): Generator<Odd> {
  const base = belongsTo(schema, valid) ? valid : sample(schema)
  const fields = isRecord(base) ? base : {}
  const members = Object.entries(schema.properties ?? {})
  const any = anyFieldOf(schema)
  if (any) {
    members.push(['armor', any])
    for (const odd of BROKEN) {
      const key = `armor${odd}`
      yield { at: within(at, '(name)'), leaf: key, value: { ...fields, [key]: sample(any) } }
    }
  }
  for (const [name, field] of members)
    for (const odd of oddValues(field, fields[name], within(at, name)))
      yield { ...odd, value: { ...fields, [name]: odd.value } }
}
