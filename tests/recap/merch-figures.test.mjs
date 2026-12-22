// FT-0198: the merchandise counting rules (pure) and where the figures may appear. Synthetic rows only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { merchYear, summarizeMerch } = await import('../../lib/merch-figures.ts')
const row = (over = {}) => ({ quantity: 1, is_signed: false, is_limited_edition: false, purchase_date: null, show_date_time: null, ...over })

test('an item belongs to its linked show\'s Eastern year, else its purchase year, else no year', () => {
  assert.equal(merchYear(row({ show_date_time: '2027-01-01T03:00:00Z', purchase_date: '2030-05-05' })), 2026, 'the show wins; 22:00 on 31 Dec Eastern is still 2026')
  assert.equal(merchYear(row({ purchase_date: '2024-07-01' })), 2024)
  assert.equal(merchYear(row()), null)
  assert.equal(merchYear(row({ purchase_date: 'not a date' })), null)
})

test('counts are units, per year; items with no year appear only in All time; none gives null', () => {
  const rows = [
    row({ quantity: 3, is_signed: true, show_date_time: '2026-03-01T20:00:00Z' }),
    row({ quantity: 1, is_limited_edition: true, purchase_date: '2026-11-02' }),
    row({ quantity: 2, show_date_time: '2025-03-01T20:00:00Z' }),
    row({ quantity: 4 }),
  ]
  assert.deepEqual(summarizeMerch(rows, 2026), { items: 4, signed: 3, limited: 1 })
  assert.deepEqual(summarizeMerch(rows, 2025), { items: 2, signed: 0, limited: 0 })
  assert.deepEqual(summarizeMerch(rows, 'all'), { items: 10, signed: 3, limited: 1 })
  assert.equal(summarizeMerch(rows, 2024), null, 'a year with no merchandise has no figures')
  assert.equal(summarizeMerch([], 'all'), null)
})

test('merchandise stays out of the story, the artwork, the copied summary and the community figures', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  for (const file of ['lib/recap-stats.ts', 'components/recap/stories/buildRecapSlides.ts', 'components/recap/stories/recapCopy.ts', 'components/recap/RecapCommunity.tsx']) {
    assert.doesNotMatch(read(file), /merch-figures|summarizeMerch|readMerchFigures/, `${file} does not use merchandise figures`)
  }
  assert.doesNotMatch(read('app/api/recap/route.ts'), /merch-figures|readMerchFigures/, 'the recap response (which holds the community) carries none')
  const server = read('lib/merch-figures.server.ts')
  assert.match(server, /\.from\('merch_items'\)[\s\S]*\.eq\('user_id', userId\)/, 'read on the member\'s session and filtered to them')
  assert.doesNotMatch(server, /service[_-]?role|createServiceClient|createAdminClient|SECRET_KEY/i, 'no elevated client')
})

test('Q-06: the merchandise count stays visible while amounts are hidden, and no amount of money is ever left unconcealed', () => {
  const records = readFileSync(new URL('../../components/recap/RecapRecords.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const amounts = records.split('\n').filter((line) => /dollars\(/.test(line))
  assert.ok(amounts.length >= 7, 'every figure and the category rows are read here')
  for (const line of amounts) {
    // Outside a PrivateValue nothing on the line may format money.
    assert.doesNotMatch(line.replace(/<PrivateValue[^>]*>\{.*?\}<\/PrivateValue>/g, ''), /dollars\(/, line.trim())
  }
  assert.doesNotMatch(records, /concealed=/, 'no amount opts out of being hidden')
  assert.match(records, /\{revealed && <span style=\{\{ width: /, 'a bar, whose length tells an amount, is drawn only once revealed')
  const merch = records.slice(records.indexOf('function Merch('), records.indexOf('function Spending('))
  assert.match(merch, /merch\.items/)
  assert.doesNotMatch(merch, /PrivateValue|dollars/, 'the units are a count, shown either way')
})
