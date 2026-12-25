// V2.2 (owner decision DEC-733): the optional Artists Seen offer right after "I went". One quiet line, never a modal, only for the
// change made in this visit, only for a show with more than one artist, gone on "Not now", opening the same sheet otherwise.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

async function mountPrompt(t, { initial, lineupSize = 3 }, run) {
  const load = async () => {
    const { ArtistsSeenPrompt } = await import(new URL('components/ArtistsSeen.tsx', root).href)
    const Host = () => {
      const [status, setStatus] = useState(initial)
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setStatus('going') }, 'Mark went'),
        createElement('button', { type: 'button', onClick: () => setStatus('maybe') }, 'Mark maybe'),
        createElement('button', { type: 'button', onClick: () => setStatus(null) }, 'Clear'),
        createElement(ArtistsSeenPrompt, { showId: 's1', status, isPast: true, lineupSize }))
    }
    return { default: Host }
  }
  await mount(t, load, { '/api/shows/s1/attendance': () => json({ sheet: null }, 500) }, async (view) => {
    const doc = view.window.document
    const click = async (el) => { await act(async () => el.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true }))); await view.settle() }
    const button = (text) => [...doc.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim().startsWith(text))
    await run({ doc, click, button })
  })
}
const offered = (doc) => doc.querySelector('[data-slot="artists-seen-prompt"]')

test('marking a past show as went offers the artists once, quietly; "Not now" removes it', async (t) => {
  await mountPrompt(t, { initial: null }, async ({ doc, click, button }) => {
    assert.equal(offered(doc), null, 'nothing before the member acts')
    await click(button('Mark went'))
    assert.ok(offered(doc))
    assert.match(offered(doc).textContent, /optional/)
    assert.equal(doc.querySelector('[role="dialog"]'), null, 'it is not a modal')
    await click(button('Not now'))
    assert.equal(offered(doc), null)
  })
})

test('a show already marked when the page opens, a one-artist show, and a different answer offer nothing', async (t) => {
  await mountPrompt(t, { initial: 'going' }, async ({ doc }) => assert.equal(offered(doc), null, 'already marked: no offer on arrival'))
  await mountPrompt(t, { initial: null, lineupSize: 1 }, async ({ doc, click, button }) => { await click(button('Mark went')); assert.equal(offered(doc), null) })
  await mountPrompt(t, { initial: null }, async ({ doc, click, button }) => {
    await click(button('Mark maybe'))
    assert.equal(offered(doc), null)
    await click(button('Mark went'))
    assert.ok(offered(doc))
    await click(button('Clear'))
    assert.equal(offered(doc), null, 'taking the answer back withdraws the offer')
  })
})

test('"Choose artists" opens the Artists Seen sheet', async (t) => {
  await mountPrompt(t, { initial: null }, async ({ doc, click, button }) => {
    await click(button('Mark went'))
    await click(button('Choose artists'))
    assert.ok(doc.querySelector('[role="dialog"]'), 'the same sheet as the action row opens')
  })
})
