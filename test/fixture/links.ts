import { treaty } from '@elysia/eden'
import { SQL } from 'bun'
import type { UnexpectedError } from '../../src/plugin.ts'
import { type DatabaseOptions, testApp } from '../../src/test/index.ts'
import { type App, type Bug, createApp } from './app.ts'

const url = process.env['TEST_DATABASE_URL']
if (!url) throw new Error('set TEST_DATABASE_URL to a Postgres that may create databases')

const migrations = `${import.meta.dir}/migrations`
export const database: DatabaseOptions = {
  url,
  migrations,
  migrate: async (target) => {
    const sql = new SQL(target, { max: 1 })
    await sql.file(`${migrations}/0001_init.sql`)
    await sql.close()
  },
}

export const linksApp = (
  bugs: readonly Bug[] = [],
  onUnexpected?: (event: UnexpectedError) => void,
) =>
  testApp({
    database,
    start: (target) => {
      const sql = new SQL(target, { max: 2 })
      return {
        app: createApp(sql, new Set(bugs), onUnexpected),
        sql,
        stop: () => sql.close({ timeout: 0 }),
      }
    },
    client: (base, headers) => treaty<App>(base, { headers }),
    signIn: (name) => ({ 'x-user': name }),
  })
