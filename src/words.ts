/** What `wordsOf` reads of an app; Elysia 1.4 and 2 both have it. */
export interface DescribedApp {
  readonly routes: readonly { readonly hooks?: object }[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function collect(schema: unknown, words: Set<string>): void {
  if (!isObject(schema)) return
  const members = Array.isArray(schema['enum']) ? (schema['enum'] as unknown[]) : []
  for (const word of [schema['const'], ...members]) if (typeof word === 'string') words.add(word)
  if (isObject(schema['properties']))
    for (const name of Object.keys(schema['properties'])) words.add(name)
  for (const nested of Object.values(schema)) collect(nested, words)
}

/**
 * The field names and enum members the app's own schemas declare. They say nothing about
 * a person, so `describeRequest` may keep them. Call it once, after the last route.
 */
export function wordsOf(app: DescribedApp): ReadonlySet<string> {
  const words = new Set<string>()
  for (const { hooks } of app.routes) {
    if (!isObject(hooks)) continue
    for (const part of ['params', 'query', 'body']) collect(hooks[part], words)
  }
  return words
}
