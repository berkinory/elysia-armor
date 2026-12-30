import { treaty } from '@elysia/eden'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, HTTPError, problem, t } from 'elysia'
import { armor, type UnexpectedError } from '../src/plugin.ts'

class SdkError extends Error {
  status = 401
}
class DriverError extends Error {}
class SlugTaken extends HTTPError.id('SLUG_TAKEN', 409) {}

const unexpected: UnexpectedError[] = []
const app = new Elysia()
  .use(armor({ onUnexpected: (event) => void unexpected.push(event) }))
  .onError(DriverError, () => problem(502, { type: 'UPSTREAM', detail: 'database unavailable' }))
  .get('/sdk', () => {
    throw new SdkError('Incorrect API key provided: sk-live-123')
  })
  .get('/driver', () => {
    throw new DriverError('10.0.0.3 refused')
  })
  .get('/taken', () => new SlugTaken('slug is taken'))
  .post(
    '/form',
    {
      body: t.Object({
        name: t.String({ minLength: 3 }),
        user: t.Object({ email: t.String({ format: 'email' }) }),
      }),
    },
    () => 'saved',
  )

let url = ''
beforeAll(() => {
  app.listen({ port: 0, hostname: '127.0.0.1' })
  url = `http://127.0.0.1:${app.server?.port}`
})
afterAll(() => app.stop(true))

test("an SDK's status and message stay on the server, under a request id", async () => {
  const response = await fetch(`${url}/sdk`, { headers: { 'x-request-id': 'req_from-proxy' } })
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain('sk-live')
  expect(response.headers.get('x-request-id')).toBe('req_from-proxy')
  expect(unexpected.at(-1)).toMatchObject({
    failure: { requestId: 'req_from-proxy', method: 'GET', route: '/sdk' },
  })
})

test('the app keeps its own error mapping, even when armor comes first', async () => {
  expect((await fetch(`${url}/driver`)).status).toBe(502)
})

test('every invalid field is named without the submitted value', async () => {
  const response = await fetch(`${url}/form`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'a', user: { email: 'secret-typo' } }),
  })
  expect(response.status).toBe(422)
  const body = await response.text()
  expect(Object.keys(JSON.parse(body).fields)).toEqual(['name', 'user.email'])
  expect(body).not.toContain('secret-typo')
})

test('a declared error reaches Eden with its code', async () => {
  const { error } = await treaty<typeof app>(url).taken.get()
  if (error?.status !== 409) throw new Error('expected 409')
  const code: 'SLUG_TAKEN' = error.value.code
  expect(code).toBe('SLUG_TAKEN')
})
