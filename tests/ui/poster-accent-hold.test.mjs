// A poster's colour is not preceded by the theme's: neutral until the poster is read, and at once when it is drawn again (DR-501).
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const { useCompanionAccent } = await import(new URL('components/companion/useCompanionAccent.ts', root).href)

const seen = []
function Card({ poster }) {
  const accent = useCompanionAccent(poster, 'show-1')
  seen.push(accent['--show-fill'] ?? 'theme')
  return createElement('p', null, 'card')
}

test('before anything is known the accent is neutral, and a card without a poster or seed keeps the theme', () => {
  seen.length = 0
  renderToString(createElement(Card, { poster: '/poster-a.png' }))
  assert.deepEqual(seen, ['var(--muted)'])
  function Bare() { seen.push(JSON.stringify(useCompanionAccent(null, null))); return null }
  renderToString(createElement(Bare))
  assert.equal(seen.at(-1), '{}')
})

test('a poster read once colours the next card from its first frame', async (t) => {
  class Unreadable { set src(_) { queueMicrotask(() => this.onerror()) } }
  const before = globalThis.Image
  globalThis.Image = Unreadable
  t.after(() => { globalThis.Image = before })
  const page = async () => ({ default: () => createElement(Card, { poster: '/poster-b.png' }) })
  seen.length = 0
  await mount(t, page, {}, async (view) => { await view.settle() })
  assert.equal(seen[0], 'var(--muted)')
  assert.match(seen.at(-1), /^#[0-9a-f]{6}$/)
  const colour = seen.at(-1)
  seen.length = 0
  await mount(t, page, {}, async (view) => { await view.settle() })
  assert.deepEqual([...new Set(seen)], [colour], 'no neutral, and never the theme colour')
})
