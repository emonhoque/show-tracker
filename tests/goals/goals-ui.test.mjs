// WS-J (FT-0201): what the member sees. Home shows goals only when there are some; the tab; templates stay inside the Create goal
// flow; the dialog never assigns anything. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')

test('Home: nothing at all without goals; otherwise quiet lines with a link to Goals, no actions', () => {
  // Which goal is written on a figure is home-plans.test.mjs.
  const year = read('components/home/HomeYear.tsx')
  const goals = year.slice(year.indexOf('{goals.length > 0 && ('), year.indexOf('{badges === null'))
  assert.match(goals, /goalTitle\(goal, goal\.artist_name\)/)
  assert.match(goals, /goal\.current[^}]*\} of \{goal\.target/)
  assert.match(goals, /href="\/profile\/goals"/)
  assert.doesNotMatch(goals, /<[Bb]utton|onClick/, 'Home asks for no action')
})

test('Home: only a member with running goals is read, and only the two closest to done are shown', () => {
  const server = read('lib/goals.server.ts')
  assert.match(server, /if \(rows\.length === 0\) return \[\]/)
  assert.match(server, /\.slice\(0, 2\)/)
  assert.match(server, /!goal\.reached/)
  assert.match(read('app/page.tsx'), /settle\('goals', on\.then\(\(states\) => \(states\.goals === 'off' \? \[\] : readHomeGoals/)
})

test('Goals and the bucket list are two Profile sections with their own pages, and neither page repeats the other', () => {
  const tabs = read('components/ProfileTabs.tsx')
  assert.match(tabs, /href: '\/profile\/goals', label: 'Goals'/)
  assert.match(tabs, /href: '\/profile\/goals\/bucket-list', label: 'Bucket list'/)
  const page = read('app/profile/goals/page.tsx')
  assert.match(page, /<ProfileShell title="Goals">\s*<PageAnswers [^\n]*\/api\/goals[^\n]*><GoalsSection \/><\/PageAnswers>\s*<\/ProfileShell>/)
  assert.match(read('app/profile/goals/bucket-list/page.tsx'), /<ProfileShell title="Bucket list">\s*<PageAnswers [^\n]*\/api\/bucket-list[^\n]*><BucketList \/><\/PageAnswers>\s*<\/ProfileShell>/)
})

test('templates are the Create goal flow and the first page of a member without goals; they pre-fill and assign nothing; the artist uses the existing search', () => {
  const section = read('components/goals/GoalsSection.tsx')
  assert.doesNotMatch(section, /GOAL_TEMPLATES|draftFromTemplate/, 'the Goals list never shows templates')
  assert.match(section, /goals\.length === 0 && starts \? <GoalStarts/)
  const starts = read('components/goals/GoalStarts.tsx')
  assert.match(starts, /onStart\(template\.label\)/, 'choosing one opens the form')
  assert.doesNotMatch(starts, /fetch\(/, 'and saves nothing')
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
