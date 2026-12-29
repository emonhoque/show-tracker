// Showdown's interface (FT-0394): a round of ten from the member's own experiences, too close to call, Undo, stopping and resuming, and the
// suggestions, which say plainly that they are suggestions. Rendered in the shared jsdom harness with synthetic data; saving is a stand-in.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const id = (n) => `f3940000-0000-4000-8000-${String(n).padStart(12, '0')}`
const entry = (n) => ({ kind: 'concert', key: id(n), pick: { show: id(n) },
  show: { id: id(n), slug: null, title: `Concert ${n}`, date_time: `${n > 5 ? 2026 : 2025}-03-${String(n + 1).padStart(2, '0')}T18:00:00Z`, venue: 'Hall', city: 'Boston', poster_url: null } })
const entries = [1, 2, 3, 4, 5, 6, 7, 8].map(entry)

async function showdown(t, props, run) {
  const load = async () => {
    const { Showdown } = await import(new URL('components/showdown/Showdown.tsx', root).href)
    const Held = () => {
      const [state, setState] = useState(props.initial)
      return createElement(Showdown, { category: 'concerts', entries, chosen: new Set(), full: false, onAdd: () => {}, ...props, state, onState: (next) => { setState(next); props.save?.(next) } })
    }
    return { default: Held }
  }
  await mount(t, load, {}, async (view) => {
    const press = async (label) => {
      const button = [...view.container.querySelectorAll('button')].find((node) => node.textContent.trim() === label || node.getAttribute('aria-label') === label || node.textContent.trim().startsWith(label))
      assert.ok(button, `no "${label}" button in: ${view.text().slice(0, 300)}`)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    const choices = () => [...view.container.querySelectorAll('.showdown-choice')]
    const pickFirst = async () => { await act(async () => { choices()[0].dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) }); await view.settle() }
    await run({ view, press, choices, pickFirst })
  })
}

test('a round: two experiences of the same kind, ten answers, then a few suggestions that say they are not a ranking', async (t) => {
  const saved = []
  await showdown(t, { save: (state) => { saved.push(state.answers.length) } }, async ({ view, press, choices, pickFirst }) => {
    assert.match(view.text(), /Which concert would you rather relive\?/)
    await press('Start')
    assert.equal(choices().length, 2)
    assert.match(view.text(), /1 of 10/)
    for (let i = 0; i < 9; i++) await pickFirst()
    await press('Too close to call')
    assert.match(view.text(), /Suggested favorites/)
    assert.match(view.text(), /not a ranking/)
    const suggested = view.container.querySelectorAll('.showdown-suggestions > li')
    assert.ok(suggested.length > 0 && suggested.length <= 3)
    assert.equal(saved.length, 10, 'every answer is kept as it is given')
    assert.equal(saved.at(-1), 10)
  })
})

test('Undo takes the last answer back, and stopping keeps the place to resume from', async (t) => {
  await showdown(t, {}, async ({ view, press, pickFirst }) => {
    await press('Start')
    await pickFirst(); await pickFirst()
    assert.match(view.text(), /3 of 10/)
    await press('Undo')
    assert.match(view.text(), /2 of 10/)
    await press('Stop for now')
    assert.match(view.text(), /Resume \(1 of 10\)/)
    await press('Resume')
    assert.match(view.text(), /2 of 10/)
  })
})

test('progress saved earlier resumes where it stopped, a year narrows the round, and starting again forgets the answers', async (t) => {
  const answers = [[`show:${id(1)}`, `show:${id(2)}`, 'f'], [`show:${id(3)}`, `show:${id(4)}`, 's'], [`show:${id(1)}`, `show:${id(3)}`, 'f']]
  const { readState } = await import(new URL('lib/showdown/state.ts', root).href)
  const initial = readState({ concerts: { a: answers, r: 0, l: 10, s: 0, p: 'all' } }).concerts
  let last = null
  await showdown(t, { initial, save: (state) => { last = state } }, async ({ view, press }) => {
    assert.match(view.text(), /Resume \(3 of 10\)/)
    const select = view.container.querySelector('select')
    await act(async () => { select.value = '2026'; select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    await view.settle()
    assert.equal(last.pool, 2026)
    // A new year is a new round; the earlier answers stay.
    assert.equal(last.answers.length, 3)
    await press('New round')
    const titles = [...view.container.querySelectorAll('.showdown-title')].map((node) => node.textContent)
    assert.ok(titles.every((title) => Number(title.split(' ')[1]) > 5), 'only that year\'s experiences')
  })
  await showdown(t, { initial: readState({ concerts: { a: Array.from({ length: 10 }, (_, i) => [`show:${id(1 + (i % 4))}`, `show:${id(5 + (i % 3))}`, 'f']), r: 0, l: 10, s: 0, p: 'all' } }).concerts, save: (state) => { last = state } }, async ({ view, press }) => {
    await press('See suggestions')
    await press('Forget my answers')
    assert.deepEqual(last.answers, [], 'every answer of the category is forgotten')
    assert.match(view.text(), /Start/)
  })
})

test('a year with fewer than two experiences says so instead of comparing', async (t) => {
  const { readState } = await import(new URL('lib/showdown/state.ts', root).href)
  const initial = readState({ concerts: { a: [], r: 0, l: 10, s: 0, p: 2024 } }).concerts
  await showdown(t, { initial }, async ({ view }) => assert.match(view.text(), /Choose a year with at least two concerts/))
})

test('a suggestion is added only by the member, says when it is on the list, and a full list says what to do', async (t) => {
  const { readState } = await import(new URL('lib/showdown/state.ts', root).href)
  const answers = [[1, 2], [1, 3], [2, 3], [2, 4], [1, 4]].map(([a, b]) => [`show:${id(a)}`, `show:${id(b)}`, 'f'])
  const initial = readState({ concerts: { a: answers, r: 0, l: 10, s: 0, p: 'all' } }).concerts
  const added = []
  await showdown(t, { initial, chosen: new Set([id(2)]), onAdd: (entry) => added.push(entry.key) }, async ({ view, press }) => {
    await press('See suggestions')
    assert.deepEqual(added, [])
    assert.match(view.text(), /On your list/)
    await press('Add Concert 1')
    assert.deepEqual(added, [id(1)])
  })
  await showdown(t, { initial, full: true }, async ({ view, press }) => {
    await press('See suggestions')
    assert.ok(view.container.querySelector('button[aria-label="Add Concert 1"]').disabled)
    assert.match(view.text(), /Your list has three/)
  })
})
