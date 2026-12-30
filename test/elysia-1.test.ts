import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, t as schema } from 'elysia-1'
import { testApp } from '../src/test/index.ts'
import { database } from './fixture/links.ts'

// The rest of the suite runs on Elysia 2; this is the same kit on an app written for 1.4.
const start = () => {
  const owners = new Map<string, string>()
  const app = new Elysia()
    .derive(({ request }) => ({ user: request.headers.get('x-user') }))
    .post(
      '/files',
      ({ user, body, status }) => {
        if (!user) return status(401)
        if (body.names.some((name) => name.includes('\u0000'))) throw new Error('bad name')
        const id = crypto.randomUUID()
        owners.set(id, user)
        return { id }
      },
      { body: schema.Object({ names: schema.Array(schema.String(), { minItems: 1 }) }) },
    )
    .get('/files/:file-id', ({ user, params, status }) => {
      if (!user) return status(401)
      return owners.has(params['file-id']) ? { owner: owners.get(params['file-id']) } : status(404)
    })
    .get('/rates', async () => (await fetch('https://rates.example.test')).status)
    .all('/debug', () => 'on')
  return { app }
}

const boot = () =>
  testApp({
    database,
    start,
    client: (url, headers) => (path: string, init?: RequestInit) =>
      fetch(url + path, { ...init, headers: { ...headers, 'content-type': 'application/json' } }),
    signIn: (name) => ({ 'x-user': name }),
  })
let t: Awaited<ReturnType<typeof boot>>
beforeAll(async () => {
  t = await boot()
})
afterAll(() => t.close())

test('the attack finds the same mistakes in an Elysia 1.4 app', async () => {
  const { findings } = await t.attack({
    records: {
      '/files/:file-id': async (owner) => {
        const response = await owner.api('/files', { method: 'POST', body: '{"names":["a"]}' })
        const { id } = (await response.json()) as { id: string }
        return { 'file-id': id }
      },
    },
    skip: ['/rates'],
  })
  expect(new Set(findings.map(({ kind, route }) => `${kind} ${route}`))).toEqual(
    new Set([
      'leak GET /files/:file-id',
      'open GET /debug',
      'open POST /debug',
      'crash POST /files',
    ]),
  )
})

test('a third party can fail under an Elysia 1.4 app', async () => {
  t.faults.host('rates.example.test', { status: 502 })
  expect(await (await t.api('/rates')).text()).toBe('502')
  await t.faults.clear()
})
