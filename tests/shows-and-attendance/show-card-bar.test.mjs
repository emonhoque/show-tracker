// The show card's action bar (V2.2): the member's answer and the show's direct actions on one line, in Detailed and in Compact.
// Every action keeps its own condition and its name; only the words became tooltips. The real card is rendered; data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { JSDOM } from 'jsdom'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/ui/toast': 'export const useToast = () => ({ showToast: () => {} })',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      'next/image': `import image from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)}; export default image.default`,
      'server-only': '',
      'next/dynamic': dynamicStub(JSON.stringify(react)),
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    return next(specifier, context)
  },
  load(url, context, next) { return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context) },
})
const { renderToStaticMarkup } = await import('react-dom/server')
const { ShowCard } = await import('../../components/ShowCard.tsx')
const { ShowActions } = await import('../../components/ShowActions.tsx')

function card(show = {}, props = {}) {
  const isPast = props.isPast ?? false
  return new JSDOM(renderToStaticMarkup(createElement(ShowCard, {
    show: { id: 'show-1', title: 'Fixture', date_time: isPast ? '2020-01-02T01:00:00Z' : '2099-01-02T01:00:00Z', time_local: '20:00', venue: 'Hall', city: 'City', myStatus: null,
      show_artists: [{ artist: 'Opener', position: 'Support', spotify_id: '', spotify_url: '' }], ...show },
    rsvps: { going: [], maybe: [], not_going: [] }, detailHref: '/shows/show-1', isPast, ...props,
  }))).window.document.querySelector('article')
}
const names = (el) => [...el.querySelectorAll('.show-rsvp-main button, .show-rsvp-main a')].map((node) => node.getAttribute('aria-label') ?? node.textContent.trim())

test('an upcoming card: the three answers, then ticket, image and the menu, all on the one line', () => {
  const upcoming = card({ ticket_url: 'https://tickets.example/1' })
  assert.deepEqual(names(upcoming), ['Going', 'Maybe', 'Not going', 'Tickets', 'Download show image', 'More options for Fixture'])
  assert.equal(upcoming.querySelectorAll('.show-actions').length, 1, 'one set of actions')
  const link = upcoming.querySelector('.show-actions a')
  assert.equal(link.getAttribute('href'), 'https://tickets.example/1')
  assert.equal(link.getAttribute('target'), '_blank')
  for (const control of upcoming.querySelectorAll('.show-actions > a, .show-actions > button:not([aria-haspopup="menu"])')) assert.ok(control.title, `an icon says what it is: ${control.outerHTML.slice(0, 90)}`)
  assert.deepEqual(names(card()), ['Going', 'Maybe', 'Not going', 'Download show image', 'More options for Fixture'], 'no ticket address, no ticket button')
})

test('a past card: Went, the image and Artists Seen; Photos and Apple Music keep their conditions', () => {
  assert.deepEqual(names(card({ myStatus: 'going' }, { isPast: true })), ['I went', 'Download show image', 'Artists Seen', 'More options for Fixture'])
  assert.deepEqual(names(card({ google_photos_url: 'https://photos.example/a' }, { isPast: true })), ['I went', 'Download show image', 'Photos', 'More options for Fixture'], 'not marked: no Artists Seen')
  assert.ok(names(card({ apple_music_url: 'https://music.apple.com/x', show_artists: [] })).includes('Apple Music'))
  assert.ok(!names(card({ apple_music_url: 'https://music.apple.com/x' })).includes('Apple Music'), 'a lineup has its own links')
})

test('a collapsed Compact row has the same bar with its expander and without the overflow menu', () => {
  assert.deepEqual(names(card({ ticket_url: 'https://tickets.example/1' }, { compact: true })), ['Going', 'Maybe', 'Not going', 'Tickets', 'Download show image', 'Expand Fixture'])
  assert.deepEqual(names(card({ myStatus: 'going' }, { compact: true, isPast: true })), ['I went', 'Download show image', 'Artists Seen', 'Expand Fixture'])
})

test('outside the card (the show page) the action row keeps its words', () => {
  const row = new JSDOM(renderToStaticMarkup(createElement(ShowActions, {
    show: { id: 's', title: 'Fixture', date_time: '2099-01-02T01:00:00Z', time_local: '20:00', venue: 'Hall', city: 'City', ticket_url: 'https://tickets.example/1', show_artists: [] },
    isPast: false, hasLineup: true, onCopyInfo() {}, onCopyLink() {},
  }))).window.document.querySelector('.show-actions')
  assert.ok(!row.hasAttribute('data-bar'))
  assert.match(row.textContent, /Tickets.*Calendar.*Download/)
})
