// VIS-D-IMPORTWRAP (Phase 9, final bounded assignment): on the Bulk Import review at 320px the action
// "Create the remaining N without Spotify profiles…" was a non-wrapping button inside a grid item with `min-width: auto`, which
// widened the whole page by 17px (scrollWidth 337 > 320). Verified in a real browser; this keeps the two rules that fix it.
// Source contract only: layout needs a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../../components/show-import/show-import.css', import.meta.url), 'utf8')
const rule = (selector) => {
  const found = css.match(new RegExp(`^${selector.replace(/[.>]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm'))
  assert.ok(found, `${selector} has a rule`)
  return found[1]
}

test('import action rows can shrink and their buttons wrap instead of widening the page', () => {
  assert.match(rule('.import-actions'), /min-width:\s*0/, 'the action row may shrink inside the grid')
  const button = rule('.import-actions > button')
  assert.match(button, /white-space:\s*normal/, 'a long label wraps')
  assert.match(button, /max-width:\s*100%/, 'a button never exceeds its row')
  assert.match(button, /height:\s*auto/, 'a wrapped label is not clipped by the fixed control height')
})
