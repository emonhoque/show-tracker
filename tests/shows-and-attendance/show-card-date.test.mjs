// FC-050: the show card states its date the same way at every width and for every poster. The summary reads title,
// venue and city, then the date and time together, then the countdown (upcoming shows only), and nothing about the
// date is drawn over the artwork, whatever its shape or when there is none. The real card is rendered; data is synthetic.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { JSDOM } from 'jsdom'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react') // before the hooks: inside them this would resolve through itself
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/ui/toast': 'export const useToast = () => ({ showToast: () => {} })',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      'next/image': `import image from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)}; export default image.default`,
      'server-only': '',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const { renderToStaticMarkup } = await import('react-dom/server')
const { ShowCard } = await import('../../components/ShowCard.tsx')
const { formatDaysUntilShow } = await import('../../lib/time.ts')

const UPCOMING = '2099-01-02T01:00:00Z' // 8:00 PM on Thursday 1 January 2099 in Boston
const PAST = '2020-01-02T01:00:00Z' // 8:00 PM on Wednesday 1 January 2020 in Boston
// Portrait, landscape and square artwork share one URL here: the shape is only known once the image loads, and the
// card no longer changes anything by shape. `null` is the missing-artwork state.
const POSTERS = [null, '/posters/fixture.jpg']

function render({ dateTime = UPCOMING, timeLocal = '20:00', isPast = false, compact = false, poster = null } = {}) {
  const markup = renderToStaticMarkup(createElement(ShowCard, {
    show: {
      id: 'show-1', title: 'Fixture Night', date_time: dateTime, time_local: timeLocal, venue: 'Hall', city: 'City',
      poster_url: poster, myStatus: null,
      show_artists: [{ artist: 'Opener', position: 'Support', spotify_id: '', spotify_url: '' }],
    },
    isPast, compact, rsvps: { going: [], maybe: [], not_going: [] }, detailHref: '/shows/show-1',
  }))
  return new JSDOM(markup).window.document.querySelector('article')
}

for (const [layout, props] of [
  ['Detailed, upcoming', { compact: false, isPast: false }],
  ['Detailed, past', { compact: false, isPast: true, dateTime: PAST }],
  ['collapsed Compact, upcoming', { compact: true, isPast: false }],
  ['collapsed Compact, past', { compact: true, isPast: true, dateTime: PAST }],
]) {
  for (const poster of POSTERS) {
    test(`${layout}, ${poster ? 'with' : 'without'} artwork: title, venue and city, date and time, countdown`, () => {
      const card = render({ ...props, poster })
      const summary = [...card.querySelector('.show-summary').children]
      const at = (selector) => summary.findIndex((node) => node.matches(selector))
      assert.equal(at('.show-title-row'), 0, 'the title comes first')
      assert.equal(at('.show-venue'), 1, 'the venue and city follow the title')
      assert.equal(at('.show-when'), 2, 'the date and time follow the venue')
      assert.equal(summary[1].textContent.trim(), 'Hall · City', 'the time is no longer part of the venue line')

      const when = summary[2]
      const time = when.querySelector('time.show-date')
      assert.equal(time.getAttribute('datetime'), props.dateTime ?? UPCOMING)
      const expected = props.isPast ? 'Wed Jan 1, 2020, 8:00 PM' : 'Thu Jan 1, 2099, 8:00 PM'
      assert.equal(time.textContent, expected, 'the full date and the time are stated together')
      assert.equal(time.querySelector('.whitespace-nowrap').textContent, '8:00 PM', 'the clock never breaks across lines')

      const countdown = when.querySelector('.show-countdown')
      if (props.isPast) assert.equal(countdown, null, 'a past show has no countdown')
      else {
        assert.equal(countdown.textContent, formatDaysUntilShow(UPCOMING))
        assert.equal(time.contains(countdown), false, 'the countdown follows the date and time, outside the machine-readable date')
      }

      const artwork = card.querySelector('.show-poster')
      assert.doesNotMatch(artwork.textContent, /\d|[AP]M/, 'nothing about the date or time is drawn over the poster (generated artwork may state the title and place, FT-0211)')
      assert.equal(card.querySelectorAll('time').length, 1, 'the date is stated once')
    })
  }
}

test('a show without a usable start time states its date alone', () => {
  const time = render({ timeLocal: '' }).querySelector('.show-when time')
  assert.equal(time.textContent, 'Thu Jan 1, 2099')
})

test('the stylesheet keeps no poster date overlay and lets the date line wrap between its parts', () => {
  const css = readFileSync(new URL('app/shows/shows.css', root), 'utf8')
  assert.doesNotMatch(css, /show-poster-badges/)
  const rule = css.match(/\.show-when \{([^}]*)\}/)?.[1] ?? ''
  assert.match(rule, /flex-wrap: wrap/)
  const poster = readFileSync(new URL('components/ShowPoster.tsx', root), 'utf8')
  assert.doesNotMatch(poster.match(/interface PosterProps \{[^}]*\}/)[0], /dateLabel|countdown/, 'the poster takes no date or countdown')
})
