// Each test makes a small PWA in a temporary Git repository and runs the real command on it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { run } from '../ledger.mjs'
import { boundTo, controlsOf, linksOf, matchRoute, nativeRouteOf, routeOf, surfacesOf, withoutComments } from '../lib/scan.mjs'

const PWA = {
  'README.md': 'x', 'tests/a.test.mjs': 'x',
  'app/page.tsx': "import { ShowCard } from '@/components/ShowCard'\nexport default () => <ShowCard href=\"/shows\" />\n",
  'app/shows/page.tsx': "import { ShowsToolbar } from '@/components/ShowsToolbar'\nexport default () => <ShowsToolbar />\n",
  'app/shows/[id]/page.tsx': "import { when } from '@/lib/time'\nexport default () => <p>{when()}</p>\n",
  'app/(legal)/terms/page.tsx': 'export default () => <p>Terms of this small application, long enough to follow.</p>\n',
  'app/api/shows/route.ts': 'export const GET = () => Response.json([])\n',
  'components/ShowCard.tsx': "import { when } from '@/lib/time'\nimport { price } from '@/lib/price'\nexport const ShowCard = () => <a href={`/shows/${id}`}>{when()} {price()}</a>\n",
  'components/ShowsToolbar.tsx': '<TabsTrigger value="upcoming">Upcoming</TabsTrigger>\n<TabsTrigger value="past">Past</TabsTrigger>\n<Dialog open />\n',
  'lib/time.ts': "export const when = () => 'tonight'\nexport const zone = 'America/New_York'\n",
  'lib/price.ts': 'export const price = () => 20\n',
  'lib/secret.server.ts': 'export const secret = 1\n',
  'next.config.ts': "export default { redirects: () => [{ source: '/members/:path*', destination: '/member/:path*' }] }\n",
}

function project(t, files = PWA) {
  const root = mkdtempSync(join(tmpdir(), 'ledger-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  const commit = (changes = {}) => {
    for (const [path, text] of Object.entries(changes)) { if (text === null) rmSync(join(root, path)); else write(path, text) }
    git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'x')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  const ledger = (...args) => { const rows = []; const code = run(args, { root, out: (text) => rows.push(text) }); return { code, text: rows.join('\n') } }
  const read = () => JSON.parse(readFileSync(join(root, 'native/porting/ledger.json'), 'utf8'))
  mkdirSync(join(root, 'native/porting'), { recursive: true })
  const base = commit(files)
  ledger('init', '--baseline', base)
  return { root, git, write, commit, ledger, read, base }
}

test('init accounts for every file and marks each status as a default of a rule', (t) => {
  const { read, ledger, base } = project(t)
  const { baseline, files, surfaces } = read()
  assert.equal(baseline.commit, base)
  assert.deepEqual(files['lib/time.ts'], { status: 'pending', rule: 'app' })
  assert.deepEqual(files['app/api/shows/route.ts'], { status: 'backend-only', rule: 'api' })
  assert.deepEqual(files['lib/secret.server.ts'], { status: 'backend-only', rule: 'server-module' })
  assert.equal(files['tests/a.test.mjs'], undefined)
  assert.deepEqual(Object.keys(surfaces), ['dialog:components/ShowsToolbar.tsx', 'redirect:/members/:path*', 'route:/', 'route:/shows', 'route:/shows/[id]', 'route:/terms', 'tab:components/ShowsToolbar.tsx#past', 'tab:components/ShowsToolbar.tsx#upcoming'])
  assert.match(ledger('report').text, /Backend only +3 +3 by rule, not reviewed/)
  assert.equal(ledger('check').code, 0)
})

test('init never replaces a ledger', (t) => {
  const { ledger, base } = project(t)
  assert.throws(() => ledger('init', '--baseline', base), /already/)
})

test('update keeps decisions, and a later change asks for a review that reconcile closes', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/time.ts': 'x' })
  ledger('set', 'lib/time.ts', '--status', 'ported', '--native', 'native/src/time.ts', '--differences', 'Uses Intl')
  const decided = read().files['lib/time.ts']
  const next = commit({ 'lib/time.ts': PWA['lib/time.ts'] + 'export const more = 1\n', 'lib/new.ts': 'export const fresh = 1\n' })
  assert.match(ledger('diff', '--to', next).text, /lib\/time\.ts +\[ported: native\/src\/time\.ts\]/)
  assert.equal(read().files['lib/new.ts'], undefined, 'diff writes nothing')
  ledger('update', '--baseline', next)
  assert.deepEqual(read().files['lib/time.ts'], decided)
  assert.equal(read().files['lib/new.ts'].status, 'pending')
  const { code, text } = ledger('check')
  assert.equal(code, 0)
  assert.match(text, /lib\/time\.ts: changed in the PWA since it was reconciled; look at native\/src\/time\.ts/)
  assert.equal(ledger('check', '--strict').code, 1)
  ledger('reconcile', 'lib/time.ts')
  assert.equal(read().files['lib/time.ts'].source.commit, next)
  assert.equal(read().files['lib/time.ts'].status, 'ported')
  assert.equal(ledger('check', '--strict').code, 0)
})

test('the review stays open over several baselines until somebody closes it', (t) => {
  const { commit, ledger } = project(t)
  commit({ 'native/src/time.ts': 'x' })
  ledger('set', 'lib/time.ts', '--status', 'ported', '--native', 'native/src/time.ts')
  ledger('update', '--baseline', commit({ 'lib/time.ts': 'export const when = 1\n' }))
  ledger('update', '--baseline', commit({ 'lib/price.ts': 'export const price = 2\n' }))
  assert.match(ledger('check').text, /lib\/time\.ts: changed in the PWA/)
})

test('a converted file is named when something it imports changed, converted or not', (t) => {
  const { commit, ledger } = project(t)
  commit({ 'native/src/ShowCard.tsx': 'x' })
  ledger('set', 'components/ShowCard.tsx', '--status', 'ported', '--native', 'native/src/ShowCard.tsx')
  ledger('update', '--baseline', commit({ 'lib/price.ts': 'export const price = () => 25\n' }))
  assert.match(ledger('check').text, /components\/ShowCard\.tsx: uses changed lib\/price\.ts; look at native\/src\/ShowCard\.tsx/)
})

test('a renamed file takes its decision and its surfaces along', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/Toolbar.tsx': 'x' })
  ledger('set', 'components/ShowsToolbar.tsx', 'tab:components/ShowsToolbar.tsx#past', '--status', 'ported', '--native', 'native/src/Toolbar.tsx')
  const next = commit({ 'components/ShowsToolbar.tsx': null, 'components/shows/Toolbar.tsx': PWA['components/ShowsToolbar.tsx'] })
  assert.match(ledger('update', '--baseline', next).text, /components\/ShowsToolbar\.tsx -> components\/shows\/Toolbar\.tsx/)
  const { files, surfaces } = read()
  assert.equal(files['components/ShowsToolbar.tsx'], undefined)
  assert.equal(files['components/shows/Toolbar.tsx'].status, 'ported')
  assert.equal(surfaces['tab:components/shows/Toolbar.tsx#past'].status, 'ported')
  assert.equal(surfaces['tab:components/shows/Toolbar.tsx#upcoming'].status, 'pending')
  assert.equal(surfaces['tab:components/ShowsToolbar.tsx#past'], undefined)
  assert.equal(ledger('check').code, 0)
})

test('a page at a new address keeps its decision and remembers the old address', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/Terms.tsx': 'x' })
  ledger('set', 'route:/terms', '--status', 'ported', '--native', 'native/src/Terms.tsx')
  ledger('update', '--baseline', commit({ 'app/(legal)/terms/page.tsx': null, 'app/(legal)/rules/page.tsx': PWA['app/(legal)/terms/page.tsx'] }))
  assert.equal(read().surfaces['route:/rules'].movedFrom, '/terms')
  assert.equal(read().surfaces['route:/terms'], undefined)
})

test('a deleted file leaves the ledger, unless native code stands for it', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/price.ts': 'x' })
  ledger('set', 'lib/price.ts', '--status', 'ported', '--native', 'native/src/price.ts')
  const next = commit({ 'lib/price.ts': null, 'lib/secret.server.ts': null })
  ledger('update', '--baseline', next)
  assert.equal(read().files['lib/secret.server.ts'], undefined)
  assert.equal(read().files['lib/price.ts'].gone, next)
  assert.match(ledger('check').text, /lib\/price\.ts: deleted in the PWA, still ported here with native\/src\/price\.ts/)
  ledger('update', '--baseline', commit({ 'lib/price.ts': PWA['lib/price.ts'] }))
  assert.equal(read().files['lib/price.ts'].gone, undefined, 'a file that comes back is followed again')
})

test('one source may have several native files, and several sources one', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/a.ts': 'x', 'native/src/b.ts': 'x' })
  ledger('set', 'lib/time.ts', '--status', 'ported', '--native', 'native/src/a.ts,native/src/b.ts')
  ledger('set', 'lib/price.ts', '--status', 'consolidated', '--native', 'native/src/a.ts')
  assert.deepEqual(read().files['lib/time.ts'].native, ['native/src/a.ts', 'native/src/b.ts'])
  assert.match(ledger('show', 'lib/price.ts').text, /same native file \(1\)\n {2}lib\/time\.ts/)
  assert.equal(ledger('check').code, 0)
})

test('a decision that misses its evidence, its file or its reason is refused and not written', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/time.ts': 'x' })
  const before = read()
  assert.throws(() => ledger('set', 'lib/time.ts', '--status', 'ported', '--native', 'native/src/none.ts'), /does not exist/)
  assert.throws(() => ledger('set', 'lib/time.ts', '--status', 'ported', '--native', 'lib/price.ts'), /not inside native/)
  assert.throws(() => ledger('set', 'lib/time.ts', '--status', 'verified', '--native', 'native/src/time.ts'), /needs "evidence"/)
  assert.throws(() => ledger('set', 'lib/time.ts', '--status', 'web-only'), /needs "differences"/)
  assert.throws(() => ledger('set', 'lib/time.ts', '--status', 'done'), /Unknown status/)
  assert.throws(() => ledger('set', 'lib/nothing.ts', '--status', 'ported'), /no entry/)
  assert.throws(() => ledger('reconcile', 'lib/time.ts'), /nobody decided/)
  assert.deepEqual(read(), before)
})

test('a converted file does not verify a surface, and a surface cannot be verified before its source is converted', (t) => {
  const { commit, ledger, read } = project(t)
  commit({ 'native/src/Show.tsx': 'x', 'native/tests/show.test.ts': 'x' })
  const proof = ['--native', 'native/src/Show.tsx', '--evidence', 'native/tests/show.test.ts']
  assert.throws(() => ledger('set', 'route:/shows/[id]', '--status', 'verified', ...proof), /is not converted/)
  ledger('set', 'app/shows/[id]/page.tsx', '--status', 'verified', ...proof)
  assert.equal(read().surfaces['route:/shows/[id]'].status, 'pending')
  assert.match(ledger('report').text, /FILES: 1 of [\s\S]*SURFACES: 0 of/)
  ledger('set', 'route:/shows/[id]', '--status', 'verified', ...proof)
  assert.match(ledger('report').text, /SURFACES: 1 of/)
})

test('a verified surface is reviewed when any file it reaches changes, in the PWA or in native code', (t) => {
  const { commit, ledger, write } = project(t)
  commit({ 'native/src/Show.tsx': 'x' })
  const proof = ['--native', 'native/src/Show.tsx', '--evidence', 'manual: opened a show on a simulator']
  ledger('set', 'app/shows/[id]/page.tsx', 'route:/shows/[id]', '--status', 'verified', ...proof)
  write('native/src/Show.tsx', 'y')
  assert.match(ledger('check').text, /route:\/shows\/\[id\]: its native code changed after it was verified/)
  assert.throws(() => ledger('set', 'route:/shows/[id]', '--status', 'verified'), /commit its native code first/)
  const next = commit({ 'native/src/Show.tsx': 'x', 'lib/time.ts': 'export const when = 1\n' })
  ledger('update', '--baseline', next)
  assert.match(ledger('check').text, /route:\/shows\/\[id\]: 1 of its files changed since it was reconciled \(lib\/time\.ts\)/)
})

test('an address no route answers is an error until it is acknowledged', (t) => {
  const { commit, ledger } = project(t)
  ledger('update', '--baseline', commit({ 'components/ShowCard.tsx': PWA['components/ShowCard.tsx'] + '<a href="/festival-map">Map</a>\n' }))
  const { code, text } = ledger('check')
  assert.equal(code, 1)
  assert.match(text, /\/festival-map: no route answers this address \(components\/ShowCard\.tsx:4\)/)
  ledger('acknowledge', '/festival-map', '--note', 'removed next week')
  assert.equal(ledger('check').code, 0)
})

test('a native link that opens no native screen is an error', (t) => {
  const { commit, ledger } = project(t)
  commit({ 'native/src/app/index.tsx': '<Link href="/shows" />\n<Link href="/gone" />\n', 'native/src/app/(tabs)/shows/index.tsx': 'x' })
  assert.match(ledger('check').text, /native link opens no screen: \/gone \(native\/src\/app\/index\.tsx:2\)/)
  assert.doesNotMatch(ledger('check').text, /opens no screen: \/shows/)
})

test('a file no rule names fails the check, and a stale branch asks for an update', (t) => {
  const { commit, ledger } = project(t)
  commit({ 'tsconfig.json': '{}' })
  assert.match(ledger('check').text, /0 errors, 0 to review/, 'tool configuration is no part of what the ledger follows')
  const next = commit({ 'widgets/new.ts': 'x' })
  assert.match(ledger('check').text, /1 PWA files that differ from the baseline/)
  ledger('update', '--baseline', next)
  const { code, text } = ledger('check')
  assert.equal(code, 1)
  assert.match(text, /widgets\/new\.ts: no rule/)
})

test('each entry is one line, so two branches merge', (t) => {
  const { root } = project(t)
  const rows = readFileSync(join(root, 'native/porting/ledger.json'), 'utf8').split('\n')
  assert.ok(rows.includes('    "lib/time.ts": {"status":"pending","rule":"app"},'))
})

test('reading source text', () => {
  assert.equal(routeOf('app/(legal)/terms/page.tsx'), '/terms')
  assert.equal(routeOf('app/page.tsx'), '/')
  assert.equal(routeOf('app/shows/ShowsPage.tsx'), null)
  assert.equal(nativeRouteOf('native/src/app/(tabs)/shows/[id].ios.tsx', 'native/src/app/'), '/shows/[id]')
  assert.equal(nativeRouteOf('native/src/app/(tabs)/_layout.tsx', 'native/src/app/'), null)
  const routes = ['/shows', '/shows/[id]', '/shows/history', '/shows/[id]/day']
  const route = (code) => matchRoute(linksOf(code)[0].address, routes)
  assert.equal(route('href={`/shows/${a({ b: 1 })}`}'), '/shows/[id]')
  assert.equal(route('href="/shows/history?year=2026#top"'), '/shows/history')
  assert.equal(route('push(`/shows${query}`)'), '/shows')
  assert.equal(route('href={`/shows/${show.slug || show.id}/day`}'), '/shows/[id]/day')
  assert.equal(route('href="/nowhere"'), null)
  assert.deepEqual(linksOf("// href=\"/old\"\nfetch('/api/shows'); accept=\"image/*\"; href=\"/shows\"").map(({ address, line }) => [address, line]), [['/shows', 2]])
  assert.equal(withoutComments('a\n/* b\nc */\nd').split('\n').length, 4)
  assert.deepEqual(surfacesOf('lib/tabs.ts', "export const registrationTabs = ['overview', 'members'] as const\n"), ['tab:lib/tabs.ts#registrationTabs.overview', 'tab:lib/tabs.ts#registrationTabs.members'])
  assert.deepEqual(controlsOf('<Button onClick={() => a > b} aria-label="Close" />\n<Link href="/x"><b>All</b> shows</Link>'), [{ line: 1, kind: 'Button', words: 'Close' }, { line: 2, kind: 'Link', words: 'All shows' }])
})

test('portable names the modules that reach no platform, and what binds the others', (t) => {
  const { commit, ledger } = project(t)
  ledger('update', '--baseline', commit({
    'lib/share.ts': "import { when } from './time'\nexport const share = () => navigator.share({ text: when() })\n",
    'lib/uses-share.ts': "import { share } from '@/lib/share'\nexport const go = share\n",
    'lib/typed.ts': "import type { Share } from '@/lib/share'\nexport const x = 1\n",
  }))
  const { text } = ledger('portable')
  assert.match(text, /Free \(3\)\n {2}lib\/price\.ts\n {2}lib\/time\.ts\n {2}lib\/typed\.ts/)
  assert.match(text, /lib\/uses-share\.ts {3}through lib\/share\.ts \(browser\)/)
  assert.deepEqual(boundTo('const window = show(a)\nreturn window.opensAt'), [])
  assert.deepEqual(boundTo('// window.location\nreturn 1'), [])
})
