// Layout rules that broke once without any test noticing: each is one line in a stylesheet or a frame.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('the administration frame brings the sheets its pages share, so a page opened directly has them', () => {
  const frame = read('components/AdminWorkspace.tsx')
  assert.match(frame, /import '@\/components\/admin\/admin-directories\.css'/)
  assert.match(frame, /import '@\/components\/settings\/admin-directory\.css'/)
})

test('the bottom bar height is known beside the app shell too, where the offline notice stands', () => {
  assert.match(read('app/globals.css'), /body:has\(\.app-shell\) \{\s*--app-nav-bottom: calc\(53px/)
  assert.match(read('components/offline/offline.css'), /bottom: calc\(16px \+ var\(--app-nav-bottom/)
})

test('page content keeps clear of a notch at either side', () => {
  const shell = read('components/AppNavigation.tsx')
  assert.match(shell, /ref=\{content\} className="[^"]*safe-area-inset-left[^"]*safe-area-inset-right/)
})

test('on a phone the expense amount shares its line with Remove only', () => {
  assert.match(read('components/expense-editor.css'), /\.expense-draft-main \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto;[^}]*\}\n\.expense-draft-category \{ grid-column: 1 \/ -1; \}/)
})

test('the date icon follows color-scheme and is not inverted on top of it', () => {
  assert.doesNotMatch(read('app/globals.css'), /calendar-picker-indicator[^}]*filter/)
})

test('the event pages: the clock line runs under the sets, and the hour lines follow the scale the grid is drawn in', () => {
  const css = read('components/companion/companion.css')
  for (const line of ['rail', 'grid', 'tall-grid']) assert.match(css, new RegExp(`\\.companion-${line}-now \\{[^}]*z-index: 0;`), line)
  for (const set of ['slot-body', 'cell', 'tall-cell']) assert.match(css, new RegExp(`\\.companion-${set} \\{[^}]*z-index: 1;`), set)
  assert.match(css, /calc\(60px \* var\(--px-min, 2\.4\)\)/)
  assert.match(read('components/companion/FestivalSchedule.tsx'), /'--px-min' as string\]: fitted/)
})

test('the welcome tour styles the two Settings choices itself, because the Settings sheet is not loaded where it opens', () => {
  const css = read('components/introduction/introduction.css')
  for (const rule of ['.privacy-group { display: grid;', '.settings-more > summary { display: flex;', '.privacy-group-notes { display: grid;']) {
    assert.ok(css.includes(`.intro-privacy ${rule}`), rule)
  }
})

test("a name on a community profile is sized by its longest word, so it is never cut inside one", () => {
  assert.match(read('components/member/member-profile.css'), /\.member-page h1 \{ --name-size: [^;]+; font-size: clamp\(1rem, 100cqi \/ \(var\(--name-word, 1\) \* 0\.6\), var\(--name-size\)\)/)
  assert.match(read('components/member/MemberIntro.tsx'), /'--name-word': longestWord\(profile\.displayName\)/)
})
