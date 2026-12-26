// The forecast line on the show page (FT-0393): asked for after the page is there, only where a forecast is expected, gone without a word
// or a gap after every failure, and never an old forecast shown as today's. The real page with the shared jsdom harness and a stubbed fetch.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { root, json, pending, mount, listShow } from '../helpers/ui/route-harness.mjs'

const ID = '39300000-0000-4000-8000-0000000000a1'
const ROUTE = `/api/shows/${ID}/weather`
const DRY = { low: 59, high: 68, chance: 10, falling: 'rain', wind: null }
const soon = (more = {}) => listShow(ID, 'Midnight Session', '15', {
  date_time: new Date(Date.now() + 26 * 3_600_000).toISOString(), venue_place: { region: 'MA', country: 'US' }, forecast_place: true, ...more,
})
const visit = (t, show, weather, run) => mount(t, () => import(new URL('components/ShowDetail.tsx', root).href)
  .then((module) => ({ default: () => createElement(module.ShowDetail, { showId: ID }) })), {
  [`/api/shows/${ID}`]: json(show), [`/api/shows/${ID}/costs`]: json({ costs: [] }), [`/api/shows/${ID}/presales`]: json({ presales: [] }), [ROUTE]: weather,
}, run)
const line = (view) => view.container.querySelector('.show-hero-main > .show-hero-weather')
const picture = (view) => line(view).querySelector('svg').getAttribute('class').match(/lucide-([a-z-]+)/)[1]

test('the line stands right after the facts, says it is a forecast to a screen reader, and its picture is silent', async (t) => {
  await visit(t, soon(), json({ weather: DRY }), async (view) => {
    assert.equal(line(view).textContent, 'Forecast: 59 to 68°F · 10% chance of rain')
    assert.equal(line(view), view.container.querySelector('.show-hero-info').nextElementSibling)
    assert.equal(line(view).querySelector('.sr-only').textContent, 'Forecast: ')
    assert.equal(line(view).querySelector('svg').getAttribute('aria-hidden'), 'true')
    assert.equal(picture(view), 'thermometer')
    assert.doesNotMatch(view.text(), /weather\.gov|National Weather/i, 'no credit and no name of the service')
    assert.equal(view.requests.filter((path) => path === ROUTE).length, 1)
  })
})

test('rain, snow and strong wind each have their picture', async (t) => {
  for (const [more, shown, words] of [
    [{ chance: 60 }, 'cloud-rain', '59 to 68°F · 60% chance of rain'],
    [{ chance: 60, falling: 'snow', low: 25, high: 31 }, 'cloud-snow', '25 to 31°F · 60% chance of snow'],
    [{ wind: 30 }, 'wind', '59 to 68°F · 10% chance of rain · wind 30 mph'],
    [{ chance: 60, wind: 30 }, 'cloud-rain', '59 to 68°F · 60% chance of rain · wind 30 mph'],
  ]) await visit(t, soon(), json({ weather: { ...DRY, ...more } }), async (view) => {
    assert.equal(picture(view), shown)
    assert.equal(line(view).textContent, `Forecast: ${words}`)
  })
})

test('the page does not wait for the forecast, and its room is there before it', async (t) => {
  await visit(t, soon(), pending, async (view) => {
    assert.ok(view.has('.show-hero-title') && view.has('.show-actions'), 'the whole page is there')
    assert.equal(line(view).textContent, '')
  })
  assert.match(readFileSync(new URL('app/shows/shows.css', root), 'utf8'), /\.show-hero-weather \{[^}]*min-height: /)
})

test('no forecast after all and every failure: the row goes, without a message, and the page is as if there were no such line', async (t) => {
  for (const answer of [json({ weather: null }), json({ error: 'Internal server error' }, 500), json({ error: 'Unauthorized' }, 401), () => { throw new TypeError('offline') }, () => new Response('<html>')]) {
    await visit(t, soon(), answer, async (view) => {
      assert.equal(line(view), null)
      assert.ok(view.has('.show-hero-title') && !view.has('[role="alert"]'))
    })
  }
})

test('a show that cannot have a forecast has no line, no room for one and no request', async (t) => {
  const none = {
    'beyond the hours of the service': soon({ date_time: new Date(Date.now() + 6.5 * 86_400_000).toISOString() }),
    'begun': soon({ date_time: new Date(Date.now() - 3_600_000).toISOString() }),
    'a place without forecasts': soon({ forecast_place: undefined }),
  }
  for (const [why, show] of Object.entries(none)) await visit(t, show, json({ weather: DRY }), async (view) => {
    assert.equal(line(view), null, why)
    assert.ok(!view.requests.includes(ROUTE), why)
  })
})

test('a page left open asks again in the next hour, and without an answer the old forecast goes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-06-10T12:20:00Z') })
  const { ShowWeatherLine } = await import(new URL('components/ShowWeatherLine.tsx', root).href)
  const { act, useState } = await import('react')
  let setNow
  function Page() { const [now, set] = useState(new Date()); setNow = set; return createElement(ShowWeatherLine, { showId: ID, now }) }
  const answers = [json({ weather: DRY }), json({ weather: null })]
  await mount(t, async () => ({ default: Page }), { [ROUTE]: () => answers.shift() }, async (view) => {
    const at = async (time) => { await act(async () => setNow(new Date(time))); await view.settle() }
    await at('2027-06-10T12:59:00Z')
    assert.match(view.text(), /59 to 68°F/)
    assert.equal(answers.length, 1, 'once an hour')
    await at('2027-06-10T13:00:00Z')
    assert.equal(answers.length, 0)
    assert.equal(view.text(), '')
  })
})

test('the forecast never stays on the device', async () => {
  const { keptPolicy } = await import(new URL('lib/kept/policy.ts', root).href)
  assert.equal(keptPolicy(ROUTE), null)
  assert.ok(keptPolicy(`/api/shows/${ID}`), 'the show itself does')
  assert.doesNotMatch(readFileSync(new URL('lib/offline/snapshot.ts', root), 'utf8'), /weather/i, 'nor in the offline copy')
})
