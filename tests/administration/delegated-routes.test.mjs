// V2.3.6 (FT-0408, threat T3): what a member with a permission can reach never works with the key that goes round every rule. This reads the sources: every
// handler behind requirePermission or permissionSession, and everything its file imports, however far away.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const slashed = (path) => relative(root, path).replaceAll('\\', '/')
const files = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name === 'route.ts' ? [join(root, dir, entry.name)] : []))
const source = (path) => readFileSync(path, 'utf8')
const GATE = /\b(requirePermission|permissionSession)\(/
const KEY = /\bcreateSupabaseAdminClient\(/

const resolve = (from, name) => {
  const base = name.startsWith('@/') ? join(root, name.slice(2)) : join(from, '..', name)
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => existsSync(path) && statSync(path).isFile())
}
/** The repository's own files a file loads (types leave nothing behind and do not count). */
const imports = (path) => [...source(path).matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm)]
  .map((match) => match[1] ?? match[2]).filter((name) => name.startsWith('@/') || name.startsWith('.')).map((name) => resolve(path, name)).filter(Boolean)

// Files that create the key's client and are loaded beside a delegated handler, each with the reason it is no way round a rule.
const REVIEWED = {
  'lib/supabase/admin.ts': 'makes the client; nothing here calls it',
  'lib/admin-alerts/index.server.ts': 'after a request to an outside service, where alerts are set up: a fixed word for the service and for how it answered, no record and no member',
  'lib/admin.ts': 'requireAdmin and isAdministrator ask app_admins; requirePermission asks on the own session',
}

export const delegatedRoutes = files('app/api').filter((path) => GATE.test(source(path)))

test('every handler open to a delegate works on the person\'s own session, never with the secret key', () => {
  assert.ok(delegatedRoutes.length >= 3, 'the badge routes at least')
  const offenders = []
  for (const path of delegatedRoutes) {
    // The file as a whole when it has no handler for administrators alone: a helper beside the handlers counts too.
    const parts = source(path).split(/^(?=export (?:async function|function|const) (?:GET|POST|PUT|PATCH|DELETE)\b)/m)
    const shared = parts[0], handlers = parts.slice(1)
    if (KEY.test(shared)) offenders.push(`${slashed(path)} (beside the handlers)`)
    for (const handler of handlers) if (GATE.test(handler) && KEY.test(handler)) offenders.push(`${slashed(path)} ${/(GET|POST|PUT|PATCH|DELETE)/.exec(handler)[1]}`)
  }
  assert.deepEqual(offenders, [])
})

test('nothing a delegated route loads creates the secret-key client, except what was reviewed', () => {
  const found = new Map()
  for (const path of delegatedRoutes) {
    const seen = new Set([path]), queue = [path]
    while (queue.length) for (const next of imports(queue.pop())) if (!seen.has(next)) { seen.add(next); queue.push(next) }
    for (const file of seen) if (file !== path && KEY.test(source(file)) && !(slashed(file) in REVIEWED)) found.set(slashed(file), [...(found.get(slashed(file)) ?? []), slashed(path)])
  }
  assert.deepEqual(Object.fromEntries(found), {}, 'review each: does the delegated handler reach it?')
})

// Which right opens which handler: what the database asks again (tests/helpers/database/administration-inventory.mjs), written out so that a mix-up shows.
const OPENED_BY = {
  'admin/corrections': { GET: 'CORRECTION_PERMISSIONS', PATCH: 'CORRECTION_PERMISSIONS' },
  'badges/admin': { GET: 'badges.manage', POST: 'badges.manage', PATCH: 'badges.manage', DELETE: 'badges.manage' },
  'badges/admin/revocation': { GET: 'badges.revoke', POST: 'badges.revoke' }, 'badges/admin/reactivation': { POST: 'badges.revoke' },
  'artists/directory': { GET: 'artists.manage' }, 'artists/identity-decisions': { GET: 'artists.manage' }, 'artists/identity-decisions/[id]': { POST: 'artists.manage' },
  'artists/[id]/apple-music': { POST: 'artists.manage' }, 'artists/[id]/apple-music/preview': { POST: 'artists.manage' }, 'artists/[id]/not-on': { POST: 'artists.manage' },
  'artists/[id]/soundcloud': { POST: 'artists.manage' }, 'artists/[id]/spotify/unlink': { POST: 'artists.manage' },
  'artists/apple-music/apply': { POST: 'artists.manage' }, 'artists/apple-music/search': { GET: 'artists.manage' }, 'artists/merge': { GET: 'artists.merge', POST: 'artists.merge' },
  'releases/directory': { GET: 'releases.manage' }, 'releases/apple-music': { GET: 'releases.manage' }, 'releases/[id]/apple-music': { GET: 'releases.manage', POST: 'releases.manage' },
  'releases/[id]/apple-music/search': { GET: 'releases.manage' },
  'venues/directory': { GET: 'venues.manage' }, 'venues/stamps': { GET: 'venues.manage' }, 'admin/nearby-places': { POST: 'venues.manage' },
  'venues/[id]/aliases': { POST: 'venues.manage', DELETE: 'venues.manage' }, 'venues/[id]/guide': { GET: 'venues.manage', PUT: 'venues.manage' }, 'venues/[id]/region': { PUT: 'venues.manage' },
  'venues/[id]/stamp': { PUT: 'venues.manage' }, 'venues/[id]': { DELETE: 'venues.merge' }, 'venues/merge': { POST: 'venues.merge' },
  'shows/directory': { GET: 'shows.manage' }, 'shows/[id]/companion': { PUT: 'shows.manage' }, 'shows/recycling': { GET: 'shows.recycle', POST: 'shows.recycle' },
  'series/directory': { GET: 'groups.manage' }, 'series/[id]/candidates': { GET: 'groups.manage' }, 'series/[id]/shows': { POST: 'groups.manage' }, 'series/[id]/shows/[showId]': { DELETE: 'groups.manage' },
  'series/[id]/festival/branding': { PUT: 'groups.manage' }, 'series/[id]/festival/info': { POST: 'groups.manage' }, 'series/[id]/festival/info/[itemId]': { PATCH: 'groups.manage', DELETE: 'groups.manage' },
  'series/[id]': { DELETE: 'groups.delete' },
}
test('every delegated handler asks for exactly the right it is listed with', () => {
  const found = {}
  for (const path of delegatedRoutes) for (const handler of source(path).split(/^(?=export (?:async function|function|const) (?:GET|POST|PUT|PATCH|DELETE)\b)/m).slice(1)) {
    const asked = [...handler.matchAll(/\b(?:requirePermission|permissionSession)\((?:'([a-z.]+)'|([^)]+))\)/g)].map((m) => m[1] ?? m[2])
    if (asked.length) (found[slashed(path).slice('app/api/'.length, -'/route.ts'.length)] ??= {})[/(GET|POST|PUT|PATCH|DELETE)/.exec(handler)[1]] = [...new Set(asked)].join(' ')
  }
  assert.deepEqual(found, OPENED_BY)
})

test('a delegated handler asks before it does anything else', () => {
  for (const path of delegatedRoutes) for (const handler of source(path).split(/^(?=export (?:async function|function) )/m).slice(1)) {
    if (!GATE.test(handler)) continue
    const before = handler.slice(0, handler.search(GATE))
    assert.doesNotMatch(before, /\.(rpc|from|storage)\(|fetch\(/, `${slashed(path)}: something is read before the question`)
  }
})

test('the picture of a secret badge may lie in the stores the application trusts, and in no other (threat T8)', async () => {
  const { TRUSTED_BLOB_STORE_IDS, blobHostForStore } = await import(new URL('../../lib/blob-store.ts', import.meta.url).href)
  const migrations = readdirSync(join(root, 'supabase/migrations')).filter((name) => source(join(root, 'supabase/migrations', name)).includes('function private.secret_badge_picture_ok(')).sort()
  const text = source(join(root, 'supabase/migrations', migrations.at(-1)))
  const rule = text.slice(text.indexOf('function private.secret_badge_picture_ok('), text.indexOf('revoke', text.indexOf('function private.secret_badge_picture_ok(')))
  const hosts = [...rule.matchAll(/https:\/\/([a-z0-9.\\-]+?)\//g)].map((match) => match[1].replaceAll('\\', '')).sort()
  assert.deepEqual(hosts, ['i.scdn.co', ...TRUSTED_BLOB_STORE_IDS.map(blobHostForStore)].sort())
})
