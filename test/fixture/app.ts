import type { SQL } from 'bun'
import { Elysia, HTTPError, NotFound, t } from 'elysia'
import { armor, type UnexpectedError } from '../../src/plugin.ts'

class SignInRequired extends HTTPError.id('SIGN_IN_REQUIRED', 401) {}
class SlugTaken extends HTTPError.id('SLUG_TAKEN', 409) {}

/** Mistakes an agent makes, each one behind its own switch. */
export type Bug =
  | 'read'
  | 'write'
  | 'nested'
  | 'list'
  | 'open'
  | 'nul'
  | 'overflow'
  | 'union'
  | 'undeclared'
  | 'wildcard'

interface Link {
  readonly id: string
  readonly workspace_id: string
  readonly slug: string
  readonly clicks: number
}

const Slug = (bugs: ReadonlySet<Bug>) =>
  t.String({
    minLength: 3,
    maxLength: 60,
    ...(bugs.has('nul') ? {} : { pattern: '^[a-z0-9-]+$' }),
    examples: ['armor-link'],
  })
const Clicks = (bugs: ReadonlySet<Bug>) =>
  bugs.has('overflow') ? t.Integer() : t.Integer({ minimum: 0, maximum: 2 ** 31 - 1 })

const Note = t.Union([
  t.Object({ kind: t.Literal('text'), text: t.String() }),
  t.Object({ kind: t.Literal('labels'), labels: t.Record(t.String(), t.String()) }),
])

// The header is the session, and every user owns the workspace that has their name.
const session = (request: Request) => {
  const user = request.headers.get('x-user')
  if (!user) throw new SignInRequired('sign in first')
  return user
}
const byId = { params: t.Object({ id: t.String({ format: 'uuid' }) }) }
const nested = {
  params: t.Object({
    workspace: t.String({ pattern: '^[a-z-]+$' }),
    id: t.String({ format: 'uuid' }),
  }),
}

export function createApp(
  sql: SQL,
  bugs: ReadonlySet<Bug> = new Set(),
  onUnexpected: (event: UnexpectedError) => void = () => {},
) {
  const one = async (query: Promise<Link[]>) => {
    const [link] = await query
    if (!link) throw new NotFound()
    return link
  }

  const app = new Elysia()
    .use(armor({ onUnexpected }))
    .get('/health', () => 'ok')
    .get('/links', async ({ request }): Promise<Link[]> => {
      const user = session(request)
      return bugs.has('list')
        ? sql`SELECT * FROM links`
        : sql`SELECT * FROM links WHERE workspace_id = ${user}`
    })
    .post(
      '/links',
      { body: t.Object({ slug: Slug(bugs) }) },
      async ({ request, body }): Promise<Link> => {
        const user = bugs.has('open')
          ? (request.headers.get('x-user') ?? 'nobody')
          : session(request)
        const [link]: Link[] = await sql`
        INSERT INTO links (workspace_id, slug) VALUES (${user}, ${body.slug})
        ON CONFLICT (slug) DO NOTHING RETURNING *`
        if (!link) throw new SlugTaken('slug is taken')
        return link
      },
    )
    .get('/links/:id', byId, ({ request, params }) => {
      const user = session(request)
      return one(
        bugs.has('read')
          ? sql`SELECT * FROM links WHERE id = ${params.id}`
          : sql`SELECT * FROM links WHERE id = ${params.id} AND workspace_id = ${user}`,
      )
    })
    .patch(
      '/links/:id',
      { ...byId, body: t.Object({ clicks: Clicks(bugs) }) },
      ({ request, params, body }) => {
        const user = session(request)
        return one(
          bugs.has('write')
            ? sql`UPDATE links SET clicks = ${body.clicks} WHERE id = ${params.id} RETURNING *`
            : sql`UPDATE links SET clicks = ${body.clicks} WHERE id = ${params.id} AND workspace_id = ${user} RETURNING *`,
        )
      },
    )
    .delete('/links/:id', byId, ({ request, params }) =>
      one(
        sql`DELETE FROM links WHERE id = ${params.id} AND workspace_id = ${session(request)} RETURNING *`,
      ),
    )
    .get('/workspaces/:workspace/links/:id', nested, ({ request, params }) => {
      if (session(request) !== params.workspace) throw new NotFound()
      return one(
        bugs.has('nested')
          ? sql`SELECT * FROM links WHERE id = ${params.id}`
          : sql`SELECT * FROM links WHERE id = ${params.id} AND workspace_id = ${params.workspace}`,
      )
    })

  if (bugs.has('union'))
    app.post('/notes', { body: Note }, async ({ request, body }) => {
      session(request)
      // The first kind never gets to the database, so only the second one can fail.
      if (body.kind === 'labels') await sql`SELECT ${JSON.stringify(body.labels)}::text::jsonb`
      return 'saved'
    })
  if (bugs.has('wildcard')) app.get('/files/*', ({ request }) => session(request))
  if (bugs.has('undeclared')) app.get('/exports/:name', ({ request }) => session(request))
  return app
}

export type App = ReturnType<typeof createApp>
