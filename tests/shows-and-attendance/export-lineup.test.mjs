// The inline lineup of an exported show image: strong names are never omitted, the rest are counted when they cannot fit.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const text = await import('../../lib/artwork/text.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')

// ---- Export lineup -----------------------------------------------------------------------------------------------------

test('flow: strong names are set bold and never omitted; the rest are counted when they cannot fit', () => {
  const { pen, log } = recorder()
  const names = ['Headline One', 'Headline Two', ...Array.from({ length: 30 }, (_, i) => `Support Act ${i + 1}`)]
  const flow = text.fitFlow(pen, names, { width: 600, weight: 400, strong: 2, strongWeight: 900, max: 30, min: 26, maxHeight: 26 * 1.35 * 2 })
  const items = flow.rows.flatMap((row) => row.items)
  assert.deepEqual(items.filter((item) => item.strong).map((item) => item.text), ['Headline One', 'Headline Two'])
  assert.ok(flow.omitted > 0 && items.at(-1).text === `+${flow.omitted} more`, 'the rest are counted')
  text.drawFlow(pen, flow, 0, 0, { text: '#ccc', strong: '#fff', dot: '#f0f' })
  const drawn = log.filter((entry) => entry[0] === 'text')
  assert.deepEqual(drawn.slice(0, 2).map((entry) => [entry[1], entry[4].split(' ')[0], entry[5]]), [['Headline One', '900', '#fff'], ['Headline Two', '900', '#fff']])
  assert.equal(drawn[2][4].split(' ')[0], '400')
  // A tiny box still keeps every strong name, shrinking instead of dropping one.
  const tight = text.fitFlow(pen, names, { width: 300, weight: 400, strong: 2, strongWeight: 900, max: 30, min: 26, maxHeight: 20 })
  assert.deepEqual(tight.rows.flatMap((row) => row.items).filter((item) => item.strong).map((item) => item.text), ['Headline One', 'Headline Two'])
  assert.equal(tight.omitted, 30)
  // The Print layout no longer drops headliners a title names; Billing keeps its own rule.
  assert.doesNotMatch(source('lib/artwork/print.ts'), /titleNamesAll/)
  assert.match(source('lib/artwork/billing.ts'), /titleAddsNothing/)
  assert.match(source('lib/artwork/create.ts'), /\[400, 500, 700, 900\]/, 'the regular weight is loaded before measuring')
})

test('records: the seven export fixtures were captured before and after in all three formats', { skip: !existsSync(new URL('.local/maint-22/screenshots/export/after/', root)) }, () => {
  const ids = ['f1-title-is-headliner', 'f2-title-names-all', 'f3-tour-with-local', 'f4-three-headliners', 'f5-support-only', 'f6-long-bill', 'f7-long-names-duplicate']
  for (const side of ['before', 'after']) for (const id of ids) for (const format of ['portrait', 'square', 'story']) {
    assert.ok(existsSync(new URL(`.local/maint-22/screenshots/export/${side}/${id}-${format}.png`, root)), `${side}/${id}-${format}`)
  }
})
