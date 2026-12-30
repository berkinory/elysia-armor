import { isRecord } from '../object.ts'
import type { Schema } from './sample.ts'

/** Both Elysia 1.4 and 2 list their routes like this. */
export interface RoutedApp {
  readonly routes: readonly {
    readonly method: string
    readonly path: string
    readonly hooks?: { readonly body?: unknown; readonly query?: unknown }
  }[]
}

/** One way into the app. */
export interface Route {
  readonly method: string
  readonly path: string
  readonly body: Schema | undefined
  readonly query: Schema | undefined
  /** The route declares a body, even when its schema is one the generator cannot read. */
  readonly takesBody: boolean
}

export const nameOf = ({ method, path }: Route) => `${method} ${path}`

// A model's name, or a schema from another library, has nothing the generator can read.
const isSchema = (value: unknown): value is Schema =>
  isRecord(value) && ('type' in value || 'anyOf' in value || 'allOf' in value)
const schemaOf = (value: unknown) => (isSchema(value) ? value : undefined)

/** `.all()` is `ALL` in Elysia 1.4 and `*` in 2. One request that reads and one that writes stand for it. */
const methodsOf = (method: string) =>
  method === 'ALL' || method === '*' ? ['GET', 'POST'] : [method]

/** The routes of an app, as `attack` takes them. */
export const routesOf = (app: RoutedApp): Route[] =>
  app.routes.flatMap(({ method, path, hooks }) =>
    methodsOf(method).map((one) => ({
      method: one,
      path,
      body: schemaOf(hooks?.body),
      query: schemaOf(hooks?.query),
      takesBody: hooks?.body !== undefined,
    })),
  )
