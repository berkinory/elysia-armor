/** The parts of a TypeBox (JSON Schema) node the generator reads. */
export interface Schema {
  readonly type?: string
  readonly const?: unknown
  readonly enum?: readonly unknown[]
  readonly default?: unknown
  readonly examples?: readonly unknown[]
  readonly anyOf?: readonly Schema[]
  readonly allOf?: readonly Schema[]
  readonly properties?: Readonly<Record<string, Schema>>
  readonly patternProperties?: Readonly<Record<string, Schema>>
  readonly additionalProperties?: boolean | Schema
  readonly required?: readonly string[]
  readonly items?: Schema
  readonly minItems?: number
  readonly minLength?: number
  readonly minimum?: number
  readonly exclusiveMinimum?: number
  readonly multipleOf?: number
  readonly format?: string
}

const BY_FORMAT: Readonly<Record<string, string>> = {
  email: 'armor@example.test',
  uri: 'https://example.test/armor',
  url: 'https://example.test/armor',
  uuid: '3f2a1c64-9a1a-4e2f-9c1e-2a0f1d3b5c77',
  date: '2030-01-01',
  'date-time': '2030-01-01T00:00:00.000Z',
}

/** A value the schema accepts, or its best guess: a `pattern` needs a body from the caller. */
export function sample(schema: Schema | undefined): unknown {
  if (!schema) return undefined
  if (schema.const !== undefined) return schema.const
  if (schema.default !== undefined) return schema.default
  if (schema.examples?.length) return schema.examples[0]
  if (schema.enum?.length) return schema.enum[0]
  if (schema.anyOf?.length) return sample(schema.anyOf[0])
  if (schema.allOf?.length) return Object.assign({}, ...schema.allOf.map(sample))

  switch (schema.type) {
    case 'string':
      return BY_FORMAT[schema.format ?? ''] ?? 'armor'.padEnd(schema.minLength ?? 0, 'x')
    case 'integer':
    case 'number': {
      const step = schema.multipleOf ?? 1
      const above = schema.exclusiveMinimum === undefined ? 1 : schema.exclusiveMinimum + step
      return Math.ceil((schema.minimum ?? above) / step) * step
    }
    case 'boolean':
      return true
    case 'null':
      return null
    case 'array':
      return Array.from({ length: schema.minItems ?? 0 }, () => sample(schema.items))
    case 'object':
      return sampleObject(schema)
    default:
      return undefined
  }
}

function sampleObject({ properties = {}, required }: Schema): Record<string, unknown> {
  const wanted = new Set(required)
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([key]) => wanted.has(key))
      .map(([key, value]) => [key, sample(value)]),
  )
}
