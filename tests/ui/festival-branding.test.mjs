// Festival branding (FT-0174 extension, MIG-145): a festival's logo, banner and stage colours. Stage colours
// are fitted to every theme so they stay readable, mark the timetable without ever replacing the stage's name, and a stage with no colour
// (or a festival with none, or an older offline copy) looks exactly as before; a logo or banner that is missing, untrusted or does not load
// leaves the page as it is without one. Rendered with the shared jsdom harness: the real Festival Mode page, a stubbed fetch. Synthetic data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import '../helpers/app/load-app-typescript.mjs'
import { root, json, mount, profile } from '../helpers/ui/route-harness.mjs'

const colours = await import(new URL('lib/companion/stage-colors.ts', root).href)
const accent = await import(new URL('lib/companion/accent.ts', root).href)
const allowlist = await import(new URL('lib/offline/allowlist.ts', root).href)

const SERIES = '20000000-0000-4000-8000-000000000174'
const DAY = '20000000-0000-4000-8000-000000000175'
const ME = 'fixture-member'
const TRUSTED = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/fest'
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString()

test('stage colours are read leniently: only stage names with #rrggbb colours, trimmed, lower case and bounded', () => {
  assert.deepEqual(colours.stageColorsOf({ ' Main ': '#E03E52', Tent: 'red', '': '#123456', Grove: 7, Hall: '#12345' }), { Main: '#e03e52' })
  for (const bad of [null, undefined, 'x', ['#123456'], 4]) assert.deepEqual(colours.stageColorsOf(bad), {})
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`Stage ${i}`, '#123456']))
  assert.equal(Object.keys(colours.stageColorsOf(many)).length, colours.STAGE_COLORS_MAX)
  assert.deepEqual(colours.stageColorsOf({ ['x'.repeat(81)]: '#123456' }), {})
})

test('every stage colour is fitted to light and dark cards: readable as text, solid as a fill, with readable ink', () => {
  const cards = [[255, 255, 255], [246, 246, 246], [250, 244, 235], [30, 30, 30], [11, 11, 13], [24, 28, 40]]
  const sources = { Yellow: '#ffff00', Navy: '#000080', Grey: '#808080', Pink: '#ff69b4', Green: '#2f9e6f', Black: '#000000', White: '#ffffff' }
  for (const card of cards) {
    const fitted = colours.fitStageColors(sources, card)
    assert.equal(fitted.size, Object.keys(sources).length)
    for (const [stage, role] of fitted) {
      const rgb = (hex) => accent.parseColor(hex)
      assert.ok(accent.contrastOf(rgb(role.text), card) >= 4.5, `${stage} text on ${card}`)
      assert.ok(accent.contrastOf(rgb(role.fill), card) >= 3, `${stage} fill on ${card}`)
      assert.ok(accent.contrastOf(rgb(role.fill), rgb(role.ink)) >= 4.5, `${stage} ink on fill on ${card}`)
    }
  }
})

test('the surface a stage\'s sets stand on keeps every text on it readable, and is not the card itself', () => {
  // Card, text and quiet text of light and dark themes, down to a theme whose quiet text only just reads on its card.
  const themes = [
    [[255, 255, 255], [23, 23, 23], [96, 96, 96]], [[250, 244, 235], [48, 36, 24], [104, 90, 74]], [[255, 255, 255], [23, 23, 23], [112, 112, 112]],
    [[30, 30, 30], [240, 240, 240], [168, 168, 168]], [[24, 28, 40], [235, 238, 245], [160, 168, 190]],
  ]
  const sources = { Yellow: '#ffff00', Navy: '#000080', Grey: '#808080', Pink: '#ff69b4', Green: '#2f9e6f', Black: '#000000', White: '#ffffff', Blue: '#2f6fed' }
  const rgb = (hex) => accent.parseColor(hex)
  for (const [card, ...inks] of themes) {
    for (const [stage, role] of colours.fitStageColors(sources, card, inks)) {
      const soft = rgb(role.soft)
      for (const ink of inks) assert.ok(accent.contrastOf(ink, soft) >= 4.5, `${ink} on ${stage}'s surface on ${card}`)
      assert.ok(accent.contrastOf(rgb(role.text), soft) >= 4.5, `${stage}'s name on its surface on ${card}`)
      assert.ok(accent.contrastOf(rgb(role.text), card) >= 4.5, `${stage}'s name on ${card}`)
      assert.ok(accent.contrastOf(rgb(role.fill), soft) > accent.contrastOf(soft, card), `a planned or marked set stands out more than the surface: ${stage} on ${card}`)
    }
  }
})

test('a stage with no colour gets no variables; the colourable stages are every day\'s, then any coloured stage no day uses any more', () => {
  const fitted = colours.fitStageColors({ Main: '#e03e52' }, [255, 255, 255])
  assert.ok(colours.stageVariables(fitted, 'Main')['--stage-fill'])
  assert.ok(colours.stageVariables(fitted, ' Main ')['--stage'], 'the timetable\'s stage text is matched trimmed')
  assert.equal(colours.stageVariables(fitted, 'Tent'), undefined)
  assert.equal(colours.stageVariables(fitted, null), undefined)
  assert.equal(colours.stageVariables(undefined, 'Main'), undefined)
  const days = [{ schedule: [{ stage: 'Main' }, { stage: null }, { stage: 'Tent' }] }, { schedule: [{ stage: 'Grove' }, { stage: 'Main' }] }]
  assert.deepEqual(colours.colourableStages(days, { Old: '#123456', Tent: '#654321' }), ['Main', 'Tent', 'Grove', 'Old'])
})

test('the offline copy keeps the logo, banner and stage colours, and an older copy without them reads as none', () => {
  const entry = { viewerId: ME, festival: { id: SERIES, name: 'Fest', type: 'festival', artwork_url: null }, days: [], planners: {}, myPicks: [], checklist: [], window: null,
    branding: { accent: '#2f9e6f', logo_url: `${TRUSTED}-logo.png`, banner_url: null, stage_colors: { Main: '#E03E52', Tent: 'nope' }, private: 'x' } }
  assert.deepEqual(allowlist.pickFestivalCompanion(entry).branding, { accent: '#2f9e6f', logo_url: `${TRUSTED}-logo.png`, banner_url: null, stage_colors: { Main: '#e03e52' } })
  assert.deepEqual(allowlist.pickFestivalCompanion({ ...entry, branding: { accent: null } }).branding, { accent: null, logo_url: null, banner_url: null, stage_colors: {} })
})

const festival = (branding) => ({
  viewerId: ME,
  festival: { id: SERIES, name: 'Fixture Fest', type: 'festival', slug: null, description: null, artwork_url: null },
  planners: {}, myPicks: ['m1'], checklist: [], window: { opensAt: minutes(-600), closesAt: minutes(900) }, info: [], branding,
  days: [{
    show: {
      id: DAY, slug: null, title: 'Fest Day', date_time: minutes(600), time_local: '14:00', city: 'Boston', venue: 'Fields', myStatus: 'going', poster_url: null, notes: null, venue_id: null,
      myTicket: { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true },
      series: { id: SERIES, name: 'Fixture Fest', type: 'festival', slug: null }, show_artists: [],
      rsvps: { going: [{ userId: ME, displayName: 'Fixture Member', avatarUrl: null }], maybe: [], not_going: [] },
    },
    venue: null, details: null, autoTab: true, window: { opensAt: minutes(300), closesAt: minutes(1200) }, arrivals: [],
    schedule: [
      { id: 'm1', show_id: DAY, kind: 'set', label: 'Main Act', entry_id: null, stage: 'Main', starts_at: minutes(620), ends_at: minutes(680) },
      { id: 't1', show_id: DAY, kind: 'set', label: 'Tent Act', entry_id: null, stage: 'Tent', starts_at: minutes(630), ends_at: minutes(700) },
    ],
  }],
})
const festivalPage = () => import(new URL('components/companion/FestivalMode.tsx', root).href).then((module) => ({ default: () => createElement(module.FestivalMode, { seriesId: SERIES }) }))
const routes = (data) => ({ [`/api/series/${SERIES}/festival`]: () => json(data), '/api/profile': json(profile) })

test('Festival Mode: a coloured stage is marked on the timetable and its filter, its name stays, and an uncoloured stage is unchanged', async (t) => {
  await mount(t, festivalPage, routes(festival({ accent: null, stage_colors: { Main: '#e03e52' } })), async (view) => {
    const tracks = [...view.container.querySelectorAll('.companion-tall-lane-track')]
    const main = tracks.find((track) => track.getAttribute('aria-label') === 'Main')
    const tent = tracks.find((track) => track.getAttribute('aria-label') === 'Tent')
    assert.ok(main && tent, 'both stages keep their named lanes')
    assert.equal(main.hasAttribute('data-stage-colour'), true)
    assert.match(main.getAttribute('style') ?? '', /--stage-fill/)
    assert.equal(tent.hasAttribute('data-stage-colour'), false)
    assert.doesNotMatch(tent.getAttribute('style') ?? '', /--stage/)
    const chips = [...view.container.querySelectorAll('.companion-festival-tools button')]
    const mainChip = chips.find((chip) => chip.textContent.includes('Main'))
    const tentChip = chips.find((chip) => chip.textContent.includes('Tent'))
    assert.ok(mainChip.querySelector('.companion-stage-dot[aria-hidden="true"]'), 'the coloured stage has a dot beside its name')
    assert.ok(mainChip.hasAttribute('data-stage-colour') && !tentChip.hasAttribute('data-stage-colour'))
    assert.equal(mainChip.textContent.trim(), 'Main', 'the dot adds no words; the name is the label')
    assert.equal(tentChip.querySelector('.companion-stage-dot'), null)
    // My day names each planned set's stage, with its colour beside it.
    await act(async () => { [...view.container.querySelectorAll('[role="radio"], input[type="radio"]')].find((radio) => (radio.closest('label')?.textContent ?? radio.textContent).includes('My day'))?.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    const meta = view.container.querySelector('.companion-itinerary .companion-slot-meta')
    assert.ok(meta, 'the plan lists the set')
    assert.equal(meta.textContent, 'Main')
    assert.ok(meta.querySelector('.companion-stage-tag'), 'the name stands on the stage\'s surface')
    assert.match(view.container.querySelector('.companion-itinerary-set[data-stage-colour]').getAttribute('style'), /--stage-soft/)
  })
})

test('Festival Mode: a long break is drawn short with its real length in words, and Full timeline draws every hour', async (t) => {
  const data = festival({ accent: null, stage_colors: {} })
  data.days[0].schedule.push({ id: 'm2', show_id: DAY, kind: 'set', label: 'Late Act', entry_id: null, stage: 'Main', starts_at: minutes(850), ends_at: minutes(910) })
  await mount(t, festivalPage, routes(data), async (view) => {
    const band = () => view.container.querySelector('.companion-grid-gap')
    const height = () => parseFloat(view.container.querySelector('.companion-tall-lane-track').style.height)
    assert.match(band()?.textContent ?? '', /^Nothing on 2 h 30 min, from \d/, 'the length is exact, and its times are read out')
    const button = [...view.container.querySelectorAll('.companion-festival-tools button')].find((entry) => entry.textContent === 'Full timeline')
    assert.equal(button.getAttribute('aria-pressed'), 'false')
    const short = height()
    await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.equal(button.getAttribute('aria-pressed'), 'true')
    assert.equal(band(), null)
    assert.ok(height() > short + 100, 'every hour has its room again')
  })
  await mount(t, festivalPage, routes(festival(null)), async (view) => {
    assert.equal(view.container.querySelector('.companion-grid-breaks'), null, 'a day without a long break has no button for it')
  })
})

test('Festival Mode: a trusted logo sits beside the name and a banner across the top; untrusted or missing ones are not shown', async (t) => {
  await mount(t, festivalPage, routes(festival({ accent: null, logo_url: `${TRUSTED}-logo.png`, banner_url: `${TRUSTED}-banner.png`, stage_colors: {} })), async (view) => {
    const logo = view.container.querySelector('.companion-title-mark img.festival-logo')
    assert.ok(logo, 'the logo is beside the title')
    assert.equal(logo.getAttribute('alt'), '', 'the name is the label; the logo is decorative')
    assert.match(view.container.querySelector('.companion-title')?.textContent ?? '', /Fixture Fest/)
    const banner = view.container.querySelector('.festival-banner img')
    assert.equal(banner?.getAttribute('src'), `${TRUSTED}-banner.png`)
    // A picture that does not load (offline) steps aside.
    await act(async () => { banner.dispatchEvent(new view.window.Event('error')) })
    await view.settle()
    assert.equal(view.container.querySelector('.festival-banner'), null)
    assert.equal(view.container.querySelector('.companion-stage-dot'), null, 'no stage colours: the timetable is drawn as before')
  })
  await mount(t, festivalPage, routes(festival({ accent: null, logo_url: 'https://example.com/logo.png', banner_url: 'https://example.com/b.png' })), async (view) => {
    assert.equal(view.container.querySelector('img.festival-logo'), null)
    assert.equal(view.container.querySelector('.festival-banner'), null)
  })
  await mount(t, festivalPage, routes(festival(null)), async (view) => {
    assert.equal(view.container.querySelector('.companion-title-mark'), null)
    assert.equal(view.container.querySelector('.festival-banner'), null)
    assert.match(view.container.querySelector('.companion-title')?.textContent ?? '', /Fixture Fest/)
  })
})
