// WS-K (FT-0329): Explore Show Tracker. The catalog rules, what counts as explored, what is hidden, and that nothing marks a guide
// except the browser after the page rendered. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { migrationRel } from '../helpers/database/migration-source.mjs'

const { catalogProblems, availableGuides } = await import('../../lib/explore/catalog.ts')
const { summarize, guideState, viewOf, neighbours } = await import('../../lib/explore/progress.ts')
const { exploreCatalog } = await import('../../content/explore/catalog.ts')
const { demoExploreCatalog: demo } = await import('../../content/explore/demo-catalog.ts')
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('both catalogs are valid, and a member sees exactly the published guides meant for everyone', () => {
  assert.deepEqual(catalogProblems(exploreCatalog), [])
  assert.deepEqual(catalogProblems(demo), [])
  const published = exploreCatalog.guides.filter((guide) => guide.status === 'published')
  assert.equal(availableGuides(exploreCatalog, { isAdmin: false }).length, published.filter((guide) => guide.audience === 'everyone').length)
  assert.equal(availableGuides(exploreCatalog, { isAdmin: true }).length, published.length)
})

test('validation names bad keys, unknown categories, internal identifiers and bad links', () => {
  const guide = demo.guides[0]
  const broken = { ...demo, guides: [{ ...guide, key: 'Bad Key' }, { ...guide, key: 'a', category: 'nowhere' }, { ...guide, key: 'b', summary: 'See FT-0329 for more', href: 'https://example.test' }, { ...guide, key: 'b', steps: [] }] }
  const problems = catalogProblems(broken).join('\n')
  assert.match(problems, /not unique or not valid/)
  assert.match(problems, /unknown category/)
  assert.match(problems, /internal identifier/)
  assert.match(problems, /in-app path/)
  assert.match(problems, /at least one step/)
})

test('retired guides and administrator guides never reach the wrong member', () => {
  const guides = [
    { ...demo.guides[0], key: 'pub', status: 'published', audience: 'everyone' },
    { ...demo.guides[0], key: 'old', status: 'retired', audience: 'everyone' },
    { ...demo.guides[0], key: 'adm', status: 'published', audience: 'admin' },
  ]
  const catalog = { ...demo, guides }
  assert.deepEqual(availableGuides(catalog, { isAdmin: false }).map((g) => g.key), ['pub'])
  assert.deepEqual(availableGuides(catalog, { isAdmin: true }).map((g) => g.key), ['pub', 'adm'])
})

test('a guide is explored at its revision; a revised guide is Updated; a guide new in the latest revision is New', () => {
  const guides = availableGuides(demo, { isAdmin: false })
  const state = (key, opened) => guideState(guides.find((g) => g.key === key), demo.revision, new Map(Object.entries(opened)))
  assert.equal(state('mark-going', {}), 'unexplored')
  assert.equal(state('goals-and-passport', {}), 'new')
  assert.equal(state('mark-going', { 'mark-going': 1 }), 'explored')
  assert.equal(state('recap', { recap: 1 }), 'updated')
  assert.equal(state('recap', { recap: 2 }), 'explored')
  assert.equal(guideState({ ...guides[0], addedIn: 1 }, 1, new Map()), 'unexplored', 'nothing is New in a first revision')
})

test('complete only when there is a guide and every guide is explored at its current revision', () => {
  const guides = availableGuides(demo, { isAdmin: false })
  assert.equal(summarize(demo, [], new Map()).complete, false, 'an empty catalog is never complete')
  const all = new Map(guides.map((g) => [g.key, g.revision]))
  assert.equal(summarize(demo, guides, all).complete, true)
  assert.equal(summarize(demo, guides, new Map([...all, ['recap', 1]])).complete, false)
  assert.equal(summarize(demo, guides, new Map([...all].filter(([key]) => key !== 'concert-day'))).complete, false)
  // A guide added afterwards makes the progress incomplete again; only the server-side award is permanent.
  const more = [...guides, { ...guides[0], key: 'later', addedIn: 2 }]
  assert.equal(summarize({ ...demo, guides: more }, more, all).complete, false)
})

test('the summary orders by category, finds where to continue and filters the views', () => {
  const guides = availableGuides(demo, { isAdmin: false })
  const opened = new Map([['mark-going', 1], ['concert-day', 1]])
  const summary = summarize(demo, guides, opened)
  assert.equal(summary.total, 4)
  assert.equal(summary.explored, 2)
  assert.equal(summary.next.key, 'goals-and-passport')
  assert.deepEqual(summary.categories.map((c) => [c.category.key, c.explored, c.guides.length]), [['plan-your-shows', 2, 2], ['your-history', 0, 2]])
  assert.deepEqual(viewOf(summary, 'unexplored').flatMap((c) => c.guides.map((g) => g.guide.key)), ['goals-and-passport', 'recap'])
  assert.deepEqual(viewOf(summary, 'new').flatMap((c) => c.guides.map((g) => g.guide.key)), ['goals-and-passport'])
  assert.equal(viewOf(summary, 'all').length, 2)
  assert.equal(summarize(demo, guides, new Map(guides.map((g) => [g.key, g.revision]))).next, null)
})

test('previous and next follow the reading order', () => {
  const guides = availableGuides(demo, { isAdmin: false })
  assert.deepEqual([neighbours(guides, demo, 'mark-going').previous, neighbours(guides, demo, 'mark-going').next?.key], [null, 'concert-day'])
  assert.equal(neighbours(guides, demo, 'recap').next, null)
  assert.equal(neighbours(guides, demo, 'goals-and-passport').previous.key, 'concert-day')
})

test('nothing marks a guide while it renders: only the browser does, after mount, so a prefetch records nothing', () => {
  const page = read('app/explore/[key]/page.tsx')
  assert.doesNotMatch(page, /markGuide|explore_progress|\.upsert|fetch\(/, 'the page itself writes nothing')
  assert.match(page, /<ExploreMark guideKey=/)
  const mark = read('components/explore/ExploreMark.tsx')
  assert.match(mark, /useEffect\(/)
  assert.match(mark, /method: 'POST'/)
  assert.match(mark, /sent\.current/, 'one request per mount')
  const route = read('app/api/explore/[key]/route.ts')
  assert.match(route, /export async function POST/)
  assert.doesNotMatch(route, /export async function GET/, 'a GET (a prefetch or a crawler) records nothing')
})

test('the Expert badge is awarded only by the server, only for a complete non-empty list, never removed', () => {
  const server = read('lib/explore/read.server.ts')
  assert.match(server, /if \(!summarize\(catalog, guides, opened\)\.complete\) return/)
  assert.match(server, /rpc\('award_show_tracker_expert'/)
  assert.doesNotMatch(server, /user_badges/, 'the application never writes or removes badges directly')
  const sql = read(migrationRel('20261231140000_explore.sql'))
  assert.match(sql, /grant execute on function public\.award_show_tracker_expert\(uuid, jsonb\) to service_role;/)
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /delete from public\.user_badges|update public\.user_badges/)
})

test('Explore stays hidden without a published guide, and costs nothing on Home then', () => {
  const server = read('lib/explore/read.server.ts')
  assert.match(server, /\|\| !exploreGuidesFor\(true\)\.guides\.length\) return null/)
  const page = read('app/explore/page.tsx')
  assert.match(page, /if \(!state\) notFound\(\)/)
  assert.match(read('app/layout.tsx'), /exploreAvailable=\{exploreOffered\}/)
  assert.match(read('components/AccountMenu.tsx'), /showExplore && \(/)
})

test('the administrator page shows counts only, never a member', () => {
  const sql = read(migrationRel('20261231140000_explore.sql'))
  assert.match(sql, /case when c\.n >= 5 then c\.n else null end/)
  const admin = read('components/explore/ExploreAdmin.tsx')
  assert.doesNotMatch(admin, /user_id|username|display_name/)
  assert.match(read('app/profile/settings/admin/explore/page.tsx'), /admin_explore_counts/)
  // The table has no administrator policy: administrators reach it only through the aggregate function.
  assert.doesNotMatch(sql, /app_admins|is_admin\(\)\) and user_id/)
})

test('the Home entry is one quiet line that stays closed once closed', () => {
  const home = read('components/home/HomeExplore.tsx')
  assert.match(home, /\/api\/explore\/dismiss/)
  assert.doesNotMatch(home, /<Card|Banner|ProgressBar/)
  const server = read('lib/explore/read.server.ts')
  assert.match(server, /if \(dismissal\.data\) return null/)
  assert.match(server, /!state\.summary\.next\) return null/)
})

test('badge evaluation may read a venue region and country: the service role is granted them, and a denied read falls back', () => {
  assert.match(read(migrationRel('20261231140000_explore.sql')), /grant select \(region, country\) on table public\.venues to service_role/)
  assert.match(read('lib/badges.ts'), /'42501'/)
})

// ---- WS-Q: Q-12, Q-13, Q-21 -----------------------------------------------------------------------------------------

test('Q-12: the visit is sent with keepalive, still only from the mounted page and never by a prefetch', () => {
  const mark = read('components/explore/ExploreMark.tsx')
  assert.match(mark, /method: 'POST', keepalive: true/)
  assert.match(mark, /useEffect\(/, 'an effect, so a prefetch (which never mounts the component) records nothing')
})

test('Q-13: Show Tracker Expert is hidden while no guide is published, never when the member holds it', async () => {
  const present = await import('../../lib/achievements/present.ts')
  const { DEFINITIONS, CONCEPTS } = await import('../../lib/achievements/catalogue.ts')
  const concept = DEFINITIONS.show_tracker_expert.concept
  const held = [{ key: 'show_tracker_expert', concept, secret: false }]
  assert.deepEqual([...present.hiddenConcepts([], true)], [concept])
  assert.deepEqual([...present.hiddenConcepts([], false)], [], 'shown once a guide is published')
  assert.deepEqual([...present.hiddenConcepts(held, true)], [], 'an earned achievement is never hidden')
  assert.equal(present.collectionTotals([], true).conceptTotal, CONCEPTS.length - 1)
  assert.equal(present.collectionTotals(held, true).conceptTotal, CONCEPTS.length)
  assert.equal(present.collectionTotals([], false).conceptTotal, CONCEPTS.length)
  assert.equal(present.conceptViews([], null, true).some((view) => view.id === concept), false)
  assert.equal(present.conceptViews([], null, false).some((view) => view.id === concept), true)
  assert.match(read('app/api/badges/route.ts'), /acknowledge && exploreAvailable\(false\) \? readExploreEnabled\(supabase\)\.then\(\(on\) => !on\) : true/)
})

test('Q-21: Explore reads administrator status through the shell\'s own cached read, and the one elevated call is the award', () => {
  const server = read('lib/explore/read.server.ts')
  assert.match(server, /readAdminStatus/)
  assert.doesNotMatch(server, /from\('app_admins'\)/, 'no second privileged read of app_admins')
  assert.equal((server.match(/createSupabaseAdminClient\(\)/g) ?? []).length, 1, 'exactly one elevated call: the Expert award')
  assert.match(read('lib/auth/account.ts'), /export const readAccessOnce = cache\([\s\S]*?export const readAdminStatus = async \(userId: string\)[^\n]*readAccessOnce\(userId\)/)
})

test('MIG-101: Explore is off by default and the server enforces it; off, nothing Explore-specific is read or worked out', () => {
  const server = read('lib/explore/read.server.ts')
  const account = read('lib/auth/account.ts')
  const layout = read('app/layout.tsx')
  // One setting read per render, shared by the shell, Home and the Explore pages (cached by member), and none at all when no guide is published.
  assert.match(account, /export const readExploreEnabledOnce = cache\(/)
  assert.match(account, /if \(!exploreGuidesFor\(true\)\.guides\.length\) return false/)
  assert.equal((account.match(/readExploreEnabled\w*\(/g) ?? []).length, 2, 'the shell asks the cached read once; nothing else in the shell reads it')
  // Off: the member's progress, dismissal and administrator reads, and the guide eligibility, are never reached.
  assert.match(server, /export async function readExplore[\s\S]*?if \(!\(await readExploreEnabledOnce\(userId\)\)\) return null\s+const \{ catalog, guides \} = exploreGuidesFor/)
  assert.match(server, /export async function readHomeExplore[\s\S]*?if \(!\(await readExploreEnabledOnce\(userId\)\) \|\| !exploreGuidesFor\(true\)\.guides\.length\) return null\s+const \[dismissal, admin\]/)
  assert.match(server, /export async function markGuide[\s\S]*?if \(!\(await readExploreEnabled\(db\)\)\) return \{ status: 'not_found', awarded: false \}\s+const \{ catalog, guides \} = exploreGuidesFor/)
  // The layout decides once, from server data; the provider receives a boolean and the client never fetches or polls it.
  assert.match(layout, /const exploreOffered = Boolean\(member\) && exploreEnabled && exploreAvailable\(access\?\.administrator === true\)/)
  assert.equal((layout.match(/exploreAvailable\(/g) ?? []).length, 1)
  assert.doesNotMatch(read('components/explore/ExploreAvailability.tsx'), /fetch\(|useEffect|setInterval/)
  // Members' direct URLs and requests are refused on the server.
  assert.match(read('app/explore/[key]/page.tsx'), /readExploreEnabledOnce\(user\.id\)\)\) notFound\(\)/)
  assert.match(read('app/api/explore/dismiss/route.ts'), /readExploreEnabled\(supabase\)\)\) return NextResponse\.json\(\{ error: 'Not found' \}, \{ status: 404 \}\)/)
  assert.match(read('app/api/badges/route.ts'), /acknowledge && exploreAvailable\(false\) \? readExploreEnabled\(supabase\)\.then\(\(on\) => !on\) : true/)
  // Only an administrator changes it, and the administrator page stays reachable while it is off.
  assert.match(read('app/api/admin/access/route.ts'), /export async function PATCH[\s\S]*?await adminSession\(\)/)
  assert.doesNotMatch(read('app/profile/settings/admin/explore/page.tsx'), /readExploreEnabled/)
})
