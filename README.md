# elysia-armor

Finds what your [Elysia](https://elysiajs.com) API forgot: records other people can read, routes that work without a session, input that crashes it, errors that leak.

```sh
bun add elysia-armor
```

Needs Bun. Works with Elysia 1.4 and 2, except the plugin, which needs 2. A community package, not affiliated with the Elysia project.

| Import                | What it is for                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `elysia-armor/test`   | [Attack your API](#attack-your-api) and [break what it depends on](#break-what-it-depends-on) in `bun test` |
| `elysia-armor/plugin` | [Errors](#errors) that say enough to you and nothing to the client                                          |
| `elysia-armor`        | [Start and stop cleanly](#start-and-stop-cleanly), and [repeat a failure](#repeat-a-failure) from a log     |

## Attack your API

This file runs as it is. It fails, because the last route forgets to ask whose note it is.

```ts
import { afterAll, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { testApp } from 'elysia-armor/test'

const notes = new Map<string, string>()
const app = new Elysia()
  .post('/notes', ({ request, set }) => {
    const user = request.headers.get('x-user')
    if (!user) return void (set.status = 401)
    const id = crypto.randomUUID()
    notes.set(id, user)
    return { id }
  })
  .get('/notes/:id', ({ request, params, set }) => {
    if (!request.headers.get('x-user')) return void (set.status = 401)
    if (!notes.has(params.id)) return void (set.status = 404)
    return { id: params.id, owner: notes.get(params.id) }
  })

const t = await testApp({
  start: () => ({ app }),
  client: (url, headers) => (path: string, init?: RequestInit) =>
    fetch(url + path, { ...init, headers }),
  signIn: (name) => ({ 'x-user': name }),
})
afterAll(t.close)

test('nobody reaches what is not theirs', async () => {
  const report = await t.attack({
    records: {
      '/notes/:id': async (owner) => (await owner.api('/notes', { method: 'POST' })).json(),
    },
  })
  expect(report.findings).toEqual([])
})
```

```
kind:   "leak"
route:  "GET /notes/:id"
detail: "another user got 200 for /notes/0b7c…: {"id":"0b7c…","owner":"armor-owner"}"
```

The routes come from the app, so a new endpoint is covered the day it is written, or the test fails until you declare it.

| Finding      | Meaning                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `leak`       | another user read or changed the record, or saw its id in a list                                       |
| `open`       | works without a session and is not listed in `public`                                                  |
| `crash`      | odd input (`%00`, half an emoji, huge numbers, broken JSON), however deep, gave a 5xx or no answer     |
| `undeclared` | the attack cannot call it: `records` does not make its parameter, or it is a WebSocket                 |
| `unproven`   | the owner's own request failed too, so a refusal proves nothing; give a body in `bodies`, or `skip` it |

| Option    | What it takes                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------- |
| `records` | how to make a record, by path. `'/notes/:id'` also covers `/notes/:id/tags`                        |
| `public`  | paths anyone may call; `'/docs*'` matches the rest too. Odd input is still sent to them            |
| `skip`    | paths never called, such as sign-out or a paid third party                                         |
| `bodies`  | bodies the schema does not give away, by `'POST /notes'`. A function gets the record and its owner |
| `queries` | the same for query values; `'*'` fills a required field of that name on any route                  |
| `empty`   | for a route that answers an unknown id with 200: says when an answer holds nothing                 |

What it does not see:

- ids inside a body or a query
- ids shorter than 8 characters, such as 42, when they show up in a list
- a refusal that still changed the data
- files and other bodies that are not JSON

### With a database and typed clients

```ts
const t = await testApp({
  database: { url: process.env.TEST_DATABASE_URL, migrations: './drizzle', migrate },
  start: (url) => {
    const db = connect(url)
    return { app: createApp(db), db, stop: () => db.$client.end() }
  },
  client: (url, headers) => treaty<App>(url, { headers }),
  signIn: async (name, { db }) => ({ cookie: await createSession(db, name) }),
})
```

Every `testApp` gets its own copy of the migrated Postgres database, and drops it on `close`. The migrations run again only when a file in their folder changes. The database in `url` itself is never touched; its user must be allowed to create databases.

`await t.user('ada')` is a signed-in user, and `(await t.user('ada')).api` the client with your types. The attack signs in `armor-owner`, `armor-stranger` and `armor-clumsy`: give each a workspace of its own.

Turn rate limits off in the test app. A route that answers 429 is reported as `unproven`.

### Break what it depends on

```ts
await t.faults.database('cut') // connections stay open and nothing arrives
await t.faults.database('down') // Postgres refuses connections
await t.faults.database({ slow: 300 })
t.faults.host('api.stripe.com', 'cut') // or 'down', { slow }, { status: 502 }
await t.faults.clear()
```

The database faults sit in a proxy between the app and Postgres, so the app needs no switch for them. Host faults cover calls made with `fetch`.

## Errors

```ts
import { armor } from 'elysia-armor/plugin'

new Elysia().use(
  armor({ onUnexpected: ({ failure }) => log.error('unexpected error', { failure }) }),
)
```

Elysia 2 already has error codes, problem documents and typed errors in Eden, so `armor()` adds only what is missing:

- `x-request-id` on every response
- every invalid field in production, not only the first, without the submitted values
- an SDK error with a `status` becomes a plain 500; Elysia would send its status and message to the client. Declare your own errors with `HTTPError.id()`, those pass through
- a `failure` for every unexpected error: one log line that is enough to [send the request again](#repeat-a-failure)

An error that your own `onError` answers is reported too. Put that `onError` before `armor()` to keep it out of the log.

## Start and stop cleanly

```ts
import { serve } from 'elysia-armor'

serve(createApp(db), {
  port: 3000,
  ping: () => probe`SELECT 1`, // a connection of its own, not the app's pool
  onStop: () => hub.closeAll(), // ends SSE streams
  close: () => db.$client.end(),
})
```

- `/health` answers from the process alone
- SIGTERM: running requests get 20 seconds to finish, then `close` runs; the exit is forced after 25
- a database that hangs three times in a row ends the process, so that a fresh one connects. One that is only down does not

With `Bun.sql`, also set `connectionTimeout: 3`: the default waits 30 seconds when a port accepts and then closes.

## Repeat a failure

```sh
docker logs api 2>&1 | bunx elysia-armor replay req_abc --header 'cookie: ...' --param id=<a local record>
```

It only sends to this machine. In a test: `await t.replay(failure, { as: ada, params: { id } })`.

The log line keeps the shape of the request, not its content: `Ada1@x.io` is stored as `Xxx9@x.xx`, with control characters and lengths intact. Kept as they are: ids, dates, numbers below nine digits, and short lowercase words such as `monthly`, unless the field's name says it is personal or secret. A lowercase first name in a field called `who` would stay readable. An error that depends on what is in the production database will not repeat.

An app that already logs its errors can record only the request, and keep nothing its own schemas do not declare. Names, ids and undeclared field names are then masked too:

```ts
import { describeRequest, wordsOf } from 'elysia-armor'

const words = wordsOf(app)
log.error({ replay: JSON.stringify(describeRequest(failedRequest, words)) })
```

## Development

```sh
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=armor postgres:18-alpine
TEST_DATABASE_URL=postgres://postgres:armor@localhost:5432/postgres bun run check
```

A release is a version tag; CI checks it, publishes it to npm and writes the release notes:

```sh
npm version patch && git push --follow-tags
```

## License

[MIT](LICENSE)
