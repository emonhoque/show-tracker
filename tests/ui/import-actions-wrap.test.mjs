// VIS-D-IMPORTWRAP: on a 320px screen an action of the import review once widened the whole page, because its long label did not wrap and its row could
// not shrink. Source contract only; the layout itself is looked at in a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(new URL(`../../components/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const rule = (css, selector) => css.split('\n').find((line) => line.startsWith(`${selector} {`) || line.startsWith(`${selector},`)) ?? assert.fail(`${selector} has a rule`)

test('the rows of the import review shrink, long names break and the actions wrap instead of widening the page', () => {
  const css = read('show-import/show-import.css')
  assert.match(rule(css, '.import-rows'), /minmax\(0, 1fr\)/)
  assert.match(rule(css, '.import-row-text'), /min-width: 0; overflow-wrap: anywhere/)
  assert.match(rule(css, '.import-choices'), /minmax\(0, 1fr\)/)
  assert.match(rule(read('import-export/import-export.css'), '.transfer-actions'), /flex-wrap: wrap/)
})
