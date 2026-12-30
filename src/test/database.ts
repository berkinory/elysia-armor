import { SQL } from 'bun'
import { resolve } from 'node:path'

/** Where test databases come from. */
export interface DatabaseOptions {
  /** A Postgres the test user may create databases on. The database it names is never touched. */
  readonly url: string
  /** Folder with the migrations. When a file in it changes, the template is built again. */
  readonly migrations: string
  /** Runs the real migrations against an empty database. */
  readonly migrate: (url: string) => Promise<unknown>
}

/** A database of one test's own. */
export interface TestDatabase {
  readonly url: string
  /** Removes it, open connections or not. */
  drop(): Promise<void>
}

const hash = (value: string) =>
  new Bun.CryptoHasher('sha256').update(value).digest('hex').slice(0, 12)

function urlFor(base: string, database: string): string {
  const url = new URL(base)
  url.pathname = `/${database}`
  return url.toString()
}

async function withAdmin<T>(url: string, run: (admin: SQL) => Promise<T>): Promise<T> {
  // One connection, so the advisory lock and the statements it guards share a session.
  const admin = new SQL(url, { max: 1 })
  try {
    return await run(admin)
  } finally {
    await admin.close()
  }
}

async function digest(folder: string): Promise<string> {
  const files = await Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: folder, onlyFiles: true }))
  if (files.length === 0) throw new Error(`no migrations in ${folder}`)
  const parts = await Promise.all(
    files.sort().map(async (file) => `${file}\0${await Bun.file(resolve(folder, file)).text()}`),
  )
  return hash(parts.join('\0'))
}

/** The migrated schema, built once per content of the migrations folder. */
async function template(admin: SQL, options: DatabaseOptions): Promise<string> {
  const folder = resolve(options.migrations)
  // The folder is part of the name: two checkouts must not drop each other's template.
  const prefix = `armor_${hash(folder)}_`
  const name = prefix + (await digest(folder))

  await admin`SELECT pg_advisory_lock(hashtext(${prefix}))`
  try {
    const existing: { datname: string }[] = await admin`
      SELECT datname FROM pg_database WHERE starts_with(datname, ${prefix})`
    if (existing.some((row) => row.datname === name)) return name

    for (const row of existing) await admin.unsafe(`DROP DATABASE "${row.datname}" WITH (FORCE)`)
    const building = `${name}_building`
    await admin.unsafe(`CREATE DATABASE "${building}"`)
    await options.migrate(urlFor(options.url, building))
    await admin.unsafe(`ALTER DATABASE "${building}" RENAME TO "${name}"`)
    return name
  } finally {
    await admin`SELECT pg_advisory_unlock(hashtext(${prefix}))`
  }
}

/**
 * A private copy of the migrated database, for a test that needs no running app.
 * The migrations run once per change to their folder; every copy after that is a clone.
 */
export async function testDatabase(options: DatabaseOptions): Promise<TestDatabase> {
  const name = `armor_test_${crypto.randomUUID().replaceAll('-', '')}`
  await withAdmin(options.url, async (admin) => {
    const source = await template(admin, options)
    await admin.unsafe(`CREATE DATABASE "${name}" TEMPLATE "${source}"`)
  })
  return {
    url: urlFor(options.url, name),
    drop: () =>
      withAdmin(options.url, async (admin) => {
        await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
      }),
  }
}
