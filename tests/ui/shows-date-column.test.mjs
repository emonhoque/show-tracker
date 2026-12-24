// The date beside the poster on the Shows list (V2.2, FT-0376). The stylesheet shows it only where the list is wide enough and then
// hides the date in the text from view; assistive tech always reads the text. Real page, stubbed fetch, no network. Synthetic data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { root, json, mount, page, none, SERIES_A, listShow } from '../helpers/ui/route-harness.mjs'

const { groupReach } = await import(new URL('components/ShowDay.tsx', root).href)
const parts = (node) => ['name', 'number', 'time', 'note'].map((part) => node.querySelector(`.show-day-${part}`)?.textContent ?? null)
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('Shows: a card has its weekday, day, time and countdown beside the poster, hidden from assistive tech, which reads the full date once', async (t) => {
  const london = listShow(id(1), 'Away', '10', { date_time: '2099-01-11T00:30:00Z', venue_time_zone: 'Europe/London', time_local: '00:30' })
  const upcoming = [listShow(id(2), 'Home', '10'), london,
    listShow(id(3), 'Tour One', '20', { series_id: SERIES_A.id, series: SERIES_A }), listShow(id(4), 'Tour Two', '20', { date_time: '2099-02-22T01:00:00Z', series_id: SERIES_A.id, series: SERIES_A })]
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none) }, async (view) => {
    const card = (n) => view.container.querySelector(`#show-${id(n)}`)
    const [name, number, time, note] = parts(card(2).querySelector('.show-lead > .show-day'))
    assert.deepEqual([name, number, time], ['Fri', '9', '8:00 PM'], 'the show day in the show zone')
    assert.match(note, /^In \d+ days$/)
    assert.equal(card(2).querySelector('.show-day').getAttribute('aria-hidden'), 'true')
    assert.equal(card(2).querySelectorAll('time').length, 1)
    assert.equal(card(2).querySelector('.show-date').textContent, 'Fri Jan 9, 2099, 8:00 PM')
    assert.deepEqual(parts(card(1)).slice(0, 3), ['Sun', '11', '12:30 AM GMT'], 'the venue\'s own day')
    // The group: its first date, and how far it reaches; its summary keeps the whole span.
    const group = view.container.querySelector('.series-card')
    assert.deepEqual(parts(group), ['Mon', '19', 'to Feb 21', null])
    assert.match(group.querySelector('.series-card-meta').textContent, /2 stops · Jan 19, 2099 .* Feb 21, 2099/)
    await view.click(group.querySelector('button').getAttribute('aria-label'))
    assert.equal(parts(card(4))[0], 'Sat, Feb 2099', 'a date in a group names its month: it can stand under another heading')
  })
})

test('the reach of a group: later, earlier, the same day, and another year', () => {
  const at = (date_time) => ({ date_time })
  assert.equal(groupReach(at('2099-08-14T20:00:00Z'), at('2099-08-16T20:00:00Z')), 'to Aug 16')
  assert.equal(groupReach(at('2020-08-16T20:00:00Z'), at('2020-08-14T20:00:00Z')), 'from Aug 14', 'the latest leads on Past')
  assert.equal(groupReach(at('2099-08-14T16:00:00Z'), at('2099-08-14T23:00:00Z')), '', 'one day')
  assert.equal(groupReach(at('2098-12-30T20:00:00Z'), at('2099-01-02T20:00:00Z')), 'to Jan 2, 2099')
})

test('the stylesheet shows one of the two, by the width of the list', () => {
  const css = readFileSync(new URL('app/shows/shows.css', root), 'utf8')
  assert.match(css, /\.show-day \{ display: none; \}/)
  const wide = css.slice(css.indexOf('@container shows'))
  assert.match(wide, /\.show-lead:has\(> \.show-day\) \{ display: flex; flex: none; align-items: center;/, 'centred on the poster, not on the card')
  assert.match(wide, /\.show-lead:has\(> \.show-day\) \+ \.show-info \.show-when, \.series-card-span \{ position: absolute;/)
})
