// FT-0202: venue, city, show and member names are typed by people. In the Passport booklet they are only ever text. Synthetic data only.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM, VirtualConsole } from 'jsdom'
import '../helpers/app/load-app-typescript.mjs'

const { window } = new JSDOM('<!doctype html><body></body>', { virtualConsole: new VirtualConsole() })
Object.assign(globalThis, { document: window.document, Element: window.Element })
const { buildCover, buildPage, stampBlock, stampLabel } = await import('../../components/passport/pages.ts')
const { buildPassport } = await import('../../lib/passport.ts')
const { buildBook } = await import('../../lib/passport-book.ts')

const HOSTILE = ['<img src=x onerror=alert(1)>', '"><b>', "O'Brien & Sons"]
const fonts = { sans: 'sans', slab: 'slab' }

test('hostile names are shown as they are typed and create no element or attribute', () => {
  for (const name of HOSTILE) {
    const facts = [{ id: '1', day: '2026-01-02', startsAt: '2026-01-02T23:00:00Z', venue: 'venue:1', city: `city:${name}`, festival: null, artists: [], artistIds: [], place: { venueName: name, city: name, region: name, country: 'US' }, show: { title: name, slug: null } }]
    const plans = [{ key: 'venue:2', name, cityKey: `city:${name}`, cityName: name, region: null, country: null, shows: [{ id: '2', slug: null, day: '2027-01-02', printed: '2027-01-02', title: name }] }]
    const passport = buildPassport(facts), book = buildBook(passport, plans)
    const holder = { name, photo: null, since: '2024-01-02', number: '12345678' }
    const context = { book, passport, holder, fonts, waiting: new Set(['venue:1']), picture: () => {}, print: () => 'none' }
    const pages = [buildCover(holder), ...book.pages.map((page, i) => buildPage(page, i, false, context)), stampBlock(book.stamps[0], () => {})]
    for (const page of pages) {
      for (const element of [page, ...page.querySelectorAll('*')]) {
        assert.ok(!(element.localName === 'img' && element.getAttribute('src')), 'no image from a name')
        for (const { name: attribute } of element.attributes) assert.ok(!attribute.startsWith('on') && !/["<>]/.test(attribute), attribute)
      }
    }
    assert.equal(pages[0].querySelector('.pb-who').textContent, name)
    const city = pages.find((page) => page.classList.contains('pb-city'))
    assert.equal(city.querySelector('h2').textContent, name)
    assert.equal(city.querySelectorAll('.pb-head b').length, 0)
    assert.equal(city.querySelector('.pb-stamp').getAttribute('aria-label'), stampLabel(book.stamps[0]))
    assert.ok(stampLabel(book.stamps[0]).startsWith(name))
  }
})

test('no module of the booklet writes markup into the page', () => {
  const folder = new URL('../../components/passport/', import.meta.url)
  for (const file of readdirSync(folder).filter((name) => /\.tsx?$/.test(name))) {
    assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write/, file)
  }
})
