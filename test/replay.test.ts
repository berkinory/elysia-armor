import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, t as schema } from 'elysia'
import { describeFailure } from '../src/failure.ts'
import { describeRequest, type Failure, wordsOf } from '../src/index.ts'
import { linksApp } from './fixture/links.ts'

const failures: Failure[] = []
let t: Awaited<ReturnType<typeof linksApp>>
beforeAll(async () => {
  t = await linksApp(['nul'], ({ failure }) => void failures.push(failure))
})
afterAll(() => t.close())

async function fail(): Promise<Failure> {
  const ada = await t.user('ada')
  const { status } = await ada.api.links.post({ slug: 'Ada Lovelace, ada@mail.io, 0555 111\u0000' })
  expect(status).toBe(500)
  return failures.at(-1)!
}

const cli = async (log: string, ...args: string[]) => {
  const child = Bun.spawn(['bun', `${import.meta.dir}/../src/cli.ts`, 'replay', ...args], {
    stdin: new Blob([log]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code: await child.exited, text: out + err }
}

test('a recorded failure holds no personal data and still fails again', async () => {
  const failure = await fail()
  const logged = JSON.stringify(failure)
  for (const personal of ['Ada', 'Lovelace', 'mail.io', '0555'])
    expect(logged).not.toContain(personal)

  const again = await t.replay(JSON.parse(logged) as Failure, { as: await t.user('ada') })
  expect(again.status).toBe(500)
})

test('a line of the message that starts with "at " does not pass for a call site', () => {
  const note = 'call me\nat 5pm on 0555 111, Ada'
  const { error } = describeFailure(new Error(`cannot save ${note}`), {
    requestId: 'req_12345678',
    method: 'POST',
    route: '/notes',
    params: {},
    query: {},
    body: { note },
  })
  expect(JSON.stringify(error)).not.toMatch(/0555|Ada/)
  expect(error.stack?.[0]).toContain('replay.test.ts')
})

test('the command finds the request in a log and repeats it', async () => {
  const failure = await fail()
  // A container name in front, and a logger that nests the failure as text.
  const log = `starting\napi-1  | ${JSON.stringify({ level: 'error', data: { failure: JSON.stringify(failure) } })}\n`

  const repeated = await cli(log, failure.requestId, '--url', t.url, '--header', 'x-user: ada')
  expect(repeated).toMatchObject({ code: 0, text: expect.stringContaining('it fails again') })
  const signedOut = await cli(log, failure.requestId, '--url', t.url)
  expect(signedOut).toMatchObject({ code: 1, text: expect.stringContaining('SIGN_IN_REQUIRED') })
  const mistyped = await cli(log, failure.requestId, '--ulr', t.url)
  expect(mistyped).toMatchObject({ code: 2, text: expect.stringContaining('--ulr') })
  const elsewhere = await cli(log, failure.requestId, '--url', 'https://api.example.com')
  expect(elsewhere).toMatchObject({
    code: 2,
    text: expect.stringContaining('only goes to this machine'),
  })
})

test('with the words of the app, only what its schemas declare stays readable', () => {
  const app = new Elysia().post(
    '/sites/:site',
    {
      params: schema.Object({ site: schema.String() }),
      body: schema.Object({
        plan: schema.UnionEnum(['free', 'pro']),
        who: schema.String(),
        tags: schema.Record(schema.String(), schema.String()),
      }),
    },
    () => 'ok',
  )
  const site = crypto.randomUUID()
  const recorded = describeRequest(
    {
      requestId: 'req_12345678',
      method: 'POST',
      route: '/sites/:site',
      params: { site },
      query: { ahmet: 'yilmaz' },
      body: { plan: 'pro', who: 'ahmet\u0000', tags: { ayse: site } },
    },
    wordsOf(app),
  )
  const nobody = '99999999-9999-4999-8999-999999999999'
  expect(recorded).toMatchObject({
    params: { site: nobody },
    query: { xxxxx: 'xxxxxx' },
    body: { plan: 'pro', who: 'xxxxx\u0000', tags: { xxxx: nobody } },
  })
})
