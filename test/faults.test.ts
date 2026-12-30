import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { testApp } from '../src/test/index.ts'
import { linksApp } from './fixture/links.ts'

const within = async <T>(ms: number, work: Promise<T>) =>
  Promise.race([work, Bun.sleep(ms).then(() => 'still waiting' as const)])

test('the database can be slow, down, or cut off, and comes back', async () => {
  const t = await linksApp()
  try {
    const ada = await t.user('ada')
    const list = async () => (await ada.api.links.get()).status
    expect(await list()).toBe(200)

    await t.faults.database({ slow: 300 })
    const started = performance.now()
    expect(await list()).toBe(200)
    expect(performance.now() - started).toBeGreaterThan(300)

    await t.faults.database('down')
    expect(await within(3_000, list())).toBe(500)
    await t.faults.clear()
    expect(await within(3_000, list())).toBe(200)

    await t.faults.database('cut')
    expect(await within(1_000, list())).toBe('still waiting')
  } finally {
    await t.close()
  }
})

test('a third party can fail or stay silent, and the timeout of the caller still works', async () => {
  const pay = async () => {
    try {
      const { status } = await fetch('https://pay.example.test/charge', {
        signal: AbortSignal.timeout(200),
      })
      return { status }
    } catch (error) {
      return { failed: error instanceof Error ? error.name : 'unknown' }
    }
  }
  const t = await testApp({
    start: () => ({ app: new Elysia().get('/pay', pay) }),
    client: (url) => async () => (await fetch(`${url}/pay`)).json(),
    signIn: () => ({}),
  })
  try {
    t.faults.host('pay.example.test', { status: 502 })
    expect(await t.api()).toEqual({ status: 502 })
    t.faults.host('pay.example.test', 'down')
    expect(await t.api()).toEqual({ failed: 'TypeError' })
    t.faults.host('pay.example.test', 'cut')
    expect(await t.api()).toEqual({ failed: 'TimeoutError' })
  } finally {
    await t.close()
  }
})
