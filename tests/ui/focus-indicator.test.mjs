// The keyboard focus indicator is one shared rule. Rings restated per component drifted apart, and controls nobody
// restated fell back to a faint browser outline.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const sources = (extension) => ['app', 'components'].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true })
    .map((name) => `${dir}/${String(name).replaceAll('\\', '/')}`)
    .filter((name) => name.endsWith(extension) && !name.startsWith('app/dev/')))
const read = (name) => readFileSync(path.join(root, name), 'utf8')

test('globals.css draws the ring for every focused control and proxy row', () => {
  const css = read('app/globals.css')
  for (const selector of [':focus-visible', '[data-focus-proxy]:has(:focus-visible)']) {
    const rule = css.slice(css.indexOf(`  ${selector} {`)).split('}')[0]
    assert.match(rule, /outline: 2px solid var\(--ring\);/, selector)
    assert.match(rule, /outline-offset: var\(--focus-ring-offset, 2px\);/, selector)
  }
  assert.doesNotMatch(css, /outline-ring\/\d/, 'no faded fallback outline')
})

test('components and stylesheets do not restate the ring', () => {
  // A destructive button only changes the ring colour.
  const restated = /focus-visible:-?outline-(?!danger)/
  assert.deepEqual(sources('.tsx').filter((name) => restated.test(read(name))), [])
  // Story frames are a dark full-screen surface with their own ring colour.
  const ruled = sources('.css').filter((name) => name !== 'app/globals.css' && !name.endsWith('stories/story.css'))
    .filter((name) => /:focus-visible\)?[^{}]*\{[^{}]*outline/.test(read(name)))
  assert.deepEqual(ruled, [])
})

test('only controls with their own visible focus treatment suppress the ring', () => {
  // Menu items highlight their whole row; a checkbox hands the ring to its row (data-focus-proxy).
  assert.deepEqual(sources('.tsx').filter((name) => /outline-(none|hidden)/.test(read(name))).sort(),
    ['components/ui/dropdown-menu.tsx', 'components/ui/form.tsx'])
  // Cards and tiles built around a hidden radio or file input.
  for (const name of ['components/ui/form.tsx', 'components/ui/segmented-control.tsx', 'components/ui/image-dropzone.tsx', 'components/AppearancePicker.tsx', 'components/recap/RecapArtworkDialog.tsx']) {
    assert.match(read(name), /data-focus-proxy/, name)
  }
})

test('dialogs scroll through DialogBody, which has room for the ring', () => {
  assert.deepEqual(sources('.tsx').filter((name) => /flex-1[^"'`]*overflow-y-auto overflow-x-hidden/.test(read(name))), [])
  assert.match(read('components/ui/dialog.tsx'), /-mx-1 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1/)
})
