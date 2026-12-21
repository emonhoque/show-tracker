// FT-0347: Play your story and Download artwork stay the two visible actions in both Recap heroes; Copy summary moves into
// one "More actions" menu and copies exactly what it did. The end-of-story Copy and Share buttons are unchanged (D-20).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')

test('both heroes show Play and Download, then the More actions menu, and no Copy summary button', () => {
  for (const file of ['components/recap/RecapPersonal.tsx', 'components/recap/RecapAllTime.tsx']) {
    const source = read(file)
    const actions = source.slice(source.indexOf('className="recap-actions"'), source.indexOf('</div>', source.indexOf('className="recap-actions"')))
    assert.match(actions, /Play your story/, `${file} keeps Play`)
    assert.match(actions, /Download<span className="max-sm:sr-only"> artwork<\/span>/, `${file} keeps Download`)
    assert.match(actions, /<RecapMoreActions onCopy=\{onCopy\} \/>/, `${file} has the menu`)
    assert.doesNotMatch(actions, /Copy summary|Copied/, `${file} no longer has a Copy button in the row`)
    assert.ok(actions.indexOf('Download<span') < actions.indexOf('RecapMoreActions'), 'the menu comes after the primary actions')
  }
})

test('the menu has one item, Copy summary, wired to the page handler; the page copies the same summary and the shared toast confirms', () => {
  const menu = read('components/recap/RecapMoreActions.tsx')
  assert.match(menu, /label="More actions"/)
  assert.match(menu, /<DropdownMenuItem onClick=\{onCopy\}>[\s\S]*Copy summary/)
  assert.equal((menu.match(/<DropdownMenuItem/g) ?? []).length, 1)
  const page = read('app/profile/recap/page.tsx')
  assert.match(page, /await copy\(generateCopySummary\(storyRecap\), 'Summary'\)/, 'the copied text and noun are unchanged')
})

test('the story outro keeps its own Copy summary and Share buttons', () => {
  const player = read('components/recap/stories/RecapStoryPlayer.tsx')
  assert.match(player, /story-share[\s\S]*Copy summary[\s\S]*Share/)
})
