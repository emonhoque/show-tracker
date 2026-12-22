// WS-J (FT-0201): what the member sees. Home shows goals only when there are some; the tab; templates stay inside the Create goal
// flow; the dialog never assigns anything. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

// Only the two small components under test are transpiled; links and the stylesheet are stubbed.
const tsxModules = ['components/home/HomeGoals.tsx', 'components/ui/progress.tsx'].map((path) => new URL(`../../${path}`, import.meta.url).href)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = { 'next/link': `import { createElement } from ${reactUrl}\nexport default function Link({ href, children, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }` }
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier === '@/components/ui/progress') return { shortCircuit: true, url: tsxModules[1] }
    return next(specifier, context)
  },
  load(url, context, next) {
    return tsxModules.includes(url) ? transpileTsx(url) : next(url, context)
  },
})

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
const { HomeGoals } = await import('../../components/home/HomeGoals.tsx')
const goal = (id, kind, current, target, extra = {}) => ({ id, kind, current, target, artist_id: null, artist_name: null, period_kind: 'year', period_start: '2027-01-01', period_end: '2027-12-31', created_at: '2027-01-02T00:00:00Z', celebrated_at: null, reached: false, state: 'active', ...extra })

test('Home: nothing at all without goals; otherwise quiet lines with a link, no actions', () => {
  assert.equal(renderToStaticMarkup(createElement(HomeGoals, { goals: [] })), '')
  const html = renderToStaticMarkup(createElement(HomeGoals, { goals: [goal('a', 'shows', 7, 10), goal('b', 'artist', 0, 1, { artist_id: 'x', artist_name: 'Band A' })] }))
  assert.match(html, /Attend 10 shows/)
  assert.match(html, /7 of 10/)
  assert.match(html, /See Band A/)
  assert.match(html, /href="\/profile\/goals"/)
  assert.doesNotMatch(html, /<button/, 'Home asks for no action')
})

test('Home: only a member with running goals is read, and only the two closest to done are shown', () => {
  const server = read('lib/goals.server.ts')
  assert.match(server, /if \(rows\.length === 0\) return \[\]/)
  assert.match(server, /\.slice\(0, 2\)/)
  assert.match(server, /!goal\.reached/)
  assert.match(read('app/page.tsx'), /settle\('goals', readHomeGoals/)
})

test('Goals and the bucket list are two Profile sections with their own pages, and neither page repeats the other', () => {
  const tabs = read('components/ProfileTabs.tsx')
  assert.match(tabs, /href: '\/profile\/goals', label: 'Goals'/)
  assert.match(tabs, /href: '\/profile\/goals\/bucket-list', label: 'Bucket list'/)
  const page = read('app/profile/goals/page.tsx')
  assert.match(page, /<ProfileShell title="Goals">\s*<GoalsSection \/>\s*<\/ProfileShell>/)
  assert.match(read('app/profile/goals/bucket-list/page.tsx'), /<ProfileShell title="Bucket list">\s*<BucketList \/>\s*<\/ProfileShell>/)
})

test('templates live only inside the Create goal flow, pre-fill and assign nothing; the artist uses the existing search', () => {
  const section = read('components/goals/GoalsSection.tsx')
  assert.doesNotMatch(section, /GOAL_TEMPLATES|draftFromTemplate/, 'the Goals list never shows templates')
  const dialog = read('components/goals/GoalDialog.tsx')
  assert.match(dialog, /GOAL_TEMPLATES/)
  assert.match(dialog, /draftFromTemplate\(GOAL_TEMPLATES\.find/)
  assert.match(dialog, /<ArtistFinder [^>]*spotify onPick=/, 'the shared finder, with Spotify after our own artists')
  assert.doesNotMatch(dialog, /fetch\(|\/api\/artists/, 'choosing an artist writes nothing')
  assert.match(dialog, /Start from/)
  assert.match(dialog, /From scratch/)
  assert.equal((dialog.match(/sendWithChoice\(goal \? `\/api\/goals\/\$\{goal\.id\}` : '\/api\/goals'/g) ?? []).length, 1, 'only the Save button creates or edits anything, in one request')
  assert.match(dialog, /\{!editing && <Field label="Start from">/, 'editing uses the same form without the template starter')
})

test('the Goals section claims each celebration through the server and plays one burst per visit', () => {
  const section = read('components/goals/GoalsSection.tsx')
  assert.match(section, /\/celebrate/)
  assert.match(section, /fireConfetti/)
  assert.equal((section.match(/fireConfetti\(/g) ?? []).length, 1)
  assert.match(section, /let played = false/)
})
