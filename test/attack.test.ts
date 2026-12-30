import { expect, test } from 'bun:test'
import type { AttackReport } from '../src/test/index.ts'
import type { Bug } from './fixture/app.ts'
import { linksApp } from './fixture/links.ts'

async function attackWith(...bugs: Bug[]): Promise<AttackReport> {
  const t = await linksApp(bugs)
  let serial = 0
  const createLink = async (owner: Awaited<ReturnType<typeof t.user>>) => {
    const { data, error } = await owner.api.links.post({ slug: `link-${(serial += 1)}` })
    if (error) throw error
    return { id: data.id, workspace: owner.name }
  }
  try {
    return await t.attack({
      records: { '/links/:id': createLink, '/workspaces/:workspace/links/:id': createLink },
      public: ['/health'],
      bodies: { 'POST /links': { slug: 'attacked' } },
    })
  } finally {
    await t.close()
  }
}

const found = ({ findings }: AttackReport) => [
  ...new Set(findings.map(({ kind, route }) => `${kind} ${route}`)),
]

test('a correct app gives no finding', async () => {
  const report = await attackWith()
  expect(report.findings).toEqual([])
  // Every route but /health: an empty list of findings must not come from an attack that proved nothing.
  expect(report.proven).toBe(report.routes - 1)
})

test.each<[Bug, string]>([
  ['read', 'leak GET /links/:id'],
  ['write', 'leak PATCH /links/:id'],
  ['nested', 'leak GET /workspaces/:workspace/links/:id'],
  ['list', 'leak GET /links'],
  ['open', 'open POST /links'],
  ['nul', 'crash POST /links'],
  ['overflow', 'crash PATCH /links/:id'],
  ['union', 'crash POST /notes'],
  ['undeclared', 'undeclared GET /exports/:name'],
  ['wildcard', 'undeclared GET /files/*'],
])('the "%s" mistake is the only thing reported', async (bug, expected) => {
  expect(found(await attackWith(bug))).toEqual([expected])
})
