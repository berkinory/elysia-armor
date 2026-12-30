/** `:id`, `:user-id`, `:id?`, and `*`, which Elysia hands to the route as a parameter named `*`. */
const PARAMETER = /:([^/?]+)\??|\*/g

/** The names of a route's parameters, in order. */
export const paramsOf = (path: string): string[] =>
  Array.from(path.matchAll(PARAMETER), ([whole, name]) => name ?? whole)

/** The route's path with its parameters filled in. What `*` stands for may hold slashes. */
export const fillPath = (path: string, valueOf: (name: string) => string): string =>
  path.replace(PARAMETER, (_, name?: string) =>
    name === undefined
      ? valueOf('*').split('/').map(encodeURIComponent).join('/')
      : encodeURIComponent(valueOf(name)),
  )
