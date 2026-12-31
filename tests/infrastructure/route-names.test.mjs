// FC-048 (QA-019): the member's own pages live under /profile and other members' pages under /member. The old
// addresses redirect with every nested path and query string; /community is reserved and has no page; API routes keep
// their names. Source-level checks; the redirects themselves are exercised against a production server in the
// assignment's verification record.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import '../helpers/app/load-app-typescript.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const read = (name) => readFileSync(path.join(root, name), 'utf8')
const pages = (dir) => readdirSync(path.join(root, dir), { recursive: true })
  .map((name) => String(name).replaceAll('\\', '/'))
  .filter((name) => name.endsWith('page.tsx'))
  .map((name) => `/${dir.slice(4)}/${name}`.replace(/\/?page\.tsx$/, '') || '/')
  .sort()

test('route inventory: /profile and /member exist; the old folders and /community do not', () => {
  for (const gone of ['app/my-profile', 'app/members', 'app/community']) assert.equal(existsSync(path.join(root, gone)), false, gone)
  assert.deepEqual(pages('app/member'), ['/member/[username]', '/member/id/[id]'])
  const profile = pages('app/profile')
  for (const route of ['/profile', '/profile/badges', '/profile/merch', '/profile/recap', '/profile/settings', '/profile/settings/account', '/profile/settings/offline', '/profile/settings/features', '/profile/spending',
    '/profile/journal', '/profile/journal/new', '/profile/journal/[id]', '/profile/journal/[id]/edit', '/profile/settings/admin/journal',
    '/profile/studio', '/profile/studio/stubs/new', '/profile/studio/stubs/[id]', '/profile/studio/festivals/new', '/profile/studio/festivals/[id]', '/profile/settings/admin/studio', '/profile/settings/admin/access',
    '/profile/settings/your-corrections', '/profile/settings/admin/corrections',
    '/profile/settings/admin/audit', '/profile/settings/registration', '/profile/invitations/admin']) {
    assert.ok(profile.includes(route), route)
  }
  assert.equal(profile.length, 48, 'every page of the former /my-profile tree moved, plus Settings → Offline (V2.1.2), Goals, its Bucket list and Passport (V2.2), Administration → Explore (V2.2), Spending and Settings → Features (V2.2.4), the Journal with its administration (V2.3.0), Studio with its own (V2.3.5), and Access Management, which took over the switch of Studio, with the two pages of the corrections (V2.3.6), Administration → Infrastructure (V2.3.9)')
  // API routes keep their names.
  assert.ok(existsSync(path.join(root, 'app/api/profile')))
})

test('old addresses redirect permanently with nested paths; query strings are carried by the framework', () => {
  const config = read('next.config.ts')
  const block = config.slice(config.indexOf('async redirects()'), config.indexOf('async headers()'))
  const rules = [...block.matchAll(/\{ source: '([^']+)', destination: '([^']+)', permanent: (true|false) \}/g)].map((m) => m.slice(1))
  assert.deepEqual(rules, [
    // The retired administration addresses reach their Settings page in one step (QA-019 follow-up).
    ['/my-profile/badges/admin', '/profile/settings/admin/badges', 'true'],
    ['/my-profile/invitations/admin', '/profile/settings/admin/registration?tab=invitations', 'true'],
    ['/my-profile/settings/registration', '/profile/settings/admin/registration', 'true'],
    ['/my-profile', '/profile', 'true'],
    ['/my-profile/:path*', '/profile/:path*', 'true'],
    ['/members/:path*', '/member/:path*', 'true'],
  ])
  assert.doesNotMatch(block, /community|\/api\//, 'no rule touches /community or an API route')
})

test('no page, link or helper still points at the old addresses', () => {
  const offenders = []
  for (const dir of ['app', 'components', 'lib', 'demo']) {
    for (const name of readdirSync(path.join(root, dir), { recursive: true })) {
      const file = `${dir}/${String(name).replaceAll('\\', '/')}`
      if (!/\.(ts|tsx|mjs)$/.test(file)) continue
      if (/['"`(]\/(?:my-profile|members)(?:[/'"`?]|\$)/.test(read(file))) offenders.push(file)
    }
  }
  assert.deepEqual(offenders, [])
})

test('member links, sign-in returns and Back labels use the new addresses', async () => {
  const { memberPath } = await import(new URL('lib/entities.ts', `file:///${root.replaceAll('\\', '/')}/`).href)
  assert.equal(memberPath({ username: 'sample', userId: '00000000-0000-4000-8000-000000000001' }), '/member/sample')
  assert.equal(memberPath({ username: null, userId: '00000000-0000-4000-8000-000000000001' }), '/member/id/00000000-0000-4000-8000-000000000001')
  // QA-011 names the page Back returns to.
  const history = read('lib/navigation-history.ts')
  assert.match(history, /if \(pathname === '\/profile'\) return 'My Shows'/)
  assert.match(history, /if \(pathname\.startsWith\('\/profile\/'\)\) return 'Profile'/)
  assert.match(history, /if \(pathname\.startsWith\('\/member\/'\)\) return 'Community profile'/)
  assert.match(history, /export function currentAppPath/, 'saved Back origins are read at their new address (tests/ui/return-navigation)')
  const member = read('app/member/[username]/page.tsx')
  assert.match(member, /redirectSignedOut\(answer\.supabase, `\/auth\/login\?next=\$\{encodeURIComponent\(`\/member\/\$\{username\}`\)\}`\)/)
  assert.match(read('lib/settings-sections.ts'), /settingsPath = '\/profile\/settings'/)
  assert.match(read('components/UsernameField.tsx'), /Your profile will be \/member\//)
})
