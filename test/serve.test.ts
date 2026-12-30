import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type TestDatabase, testDatabase } from '../src/test/database.ts'
import { databaseProxy } from '../src/test/faults.ts'
import { database } from './fixture/links.ts'

let db: TestDatabase
beforeAll(async () => {
  db = await testDatabase(database)
})
afterAll(() => db.drop())

let nextPort = 39_400 + (process.pid % 500)
async function start(databaseUrl = '', major = '2') {
  const port = (nextPort += 1)
  const child = Bun.spawn(
    ['bun', `${import.meta.dir}/fixture/server.ts`, String(port), databaseUrl, major],
    {
      stdout: 'pipe',
      stderr: 'inherit',
    },
  )
  const url = `http://localhost:${port}`
  while (
    !(await fetch(`${url}/health`).then(
      (r) => r.ok,
      () => false,
    ))
  )
    await Bun.sleep(50)
  return { child, url }
}

test.each(['1', '2'])(
  'on Elysia %s, SIGTERM lets the running request finish, then closes and exits with 0',
  async (major) => {
    const { child, url } = await start('', major)
    const running = fetch(`${url}/slow`).then((response) => response.text())
    await Bun.sleep(200)
    child.kill('SIGTERM')
    child.kill('SIGTERM')
    expect(await running).toBe('finished')
    expect(await child.exited).toBe(0)
    expect(await new Response(child.stdout).text()).toContain('closed')
  },
)

test('a silent database ends the process; one that is down does not', async () => {
  const [silent, down] = await Promise.all([databaseProxy(db.url), databaseProxy(db.url)])
  const [stuck, waiting] = await Promise.all([start(silent.url), start(down.url)])
  await Bun.sleep(3_000)
  await Promise.all([silent.set('cut'), down.set('down')])
  expect(await stuck.child.exited).toBe(1)
  expect((await fetch(`${waiting.url}/health`)).status).toBe(200)
  waiting.child.kill()
  await waiting.child.exited
  await Promise.all([silent.close(), down.close()])
}, 40_000)
