import { SQL } from 'bun'
import { Elysia as Elysia2 } from 'elysia'
import { Elysia as Elysia1 } from 'elysia-1'
import { serve } from '../../src/index.ts'

const [, , port, databaseUrl, major] = process.argv
const sql = databaseUrl ? new SQL(databaseUrl, { max: 1 }) : undefined

const slow = async () => {
  await Bun.sleep(1_000)
  return 'finished'
}

serve(major === '1' ? new Elysia1().get('/slow', slow) : new Elysia2().get('/slow', slow), {
  port: Number(port),
  ...(sql && { ping: () => sql`SELECT 1` }),
  close: () => console.log('closed'),
})
console.log('ready')
