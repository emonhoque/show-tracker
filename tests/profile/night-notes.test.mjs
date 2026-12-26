// FT-0385: the one line a night has on My Shows (lib/night-notes.ts). The counts themselves come from the attendance rules every page shares.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
const { nightNotes } = await import('../../lib/night-notes.ts')
const act = (name) => ({ key: name.toLowerCase(), name })
const went = (id, day, people, venue = null) => ({ id, startsAt: `2026-01-${day}T01:00:00Z`, people, venue })

test('a night is read by the artist billed first among those seen, in the order the nights happened, with a new venue named', () => {
  const notes = nightNotes([went('c', '20', [act('Nova')], 'v1'), went('a', '02', [act('Nova'), act('Kit')], 'v1'), went('b', '11', [act('Kit')], 'v2')], [])
  assert.deepEqual(Object.fromEntries(notes), {
    a: { text: 'First time seeing Nova, new venue', first: true }, b: { text: 'Your 2nd time seeing Kit, new venue', first: false }, c: { text: 'Your 2nd time seeing Nova', first: false },
  })
})

test('a night without a known artist says it of the venue; one without either says nothing', () => {
  const notes = nightNotes([went('a', '02', [], 'v1'), went('b', '03', [], 'v1'), went('c', '04', null, null)], [])
  assert.deepEqual([notes.get('a'), notes.get('b'), notes.get('c')], [{ text: 'Your first time at this venue', first: true }, { text: 'Your 2nd time at this venue', first: false }, undefined])
})

test('plans read as what they would be: one the member goes to counts towards the next, a Maybe does not', () => {
  const plan = (id, month, going, lead = act('Nova')) => ({ id, startsAt: `2027-${month}-01T01:00:00Z`, lead, going })
  const notes = nightNotes([went('a', '02', [act('Nova')])], [plan('z', '04', true), plan('x', '02', true), plan('y', '03', false), plan('new', '05', false, act('Echo')), plan('none', '06', true, null)])
  assert.deepEqual(['x', 'y', 'z', 'new', 'none'].map((id) => notes.get(id)?.text), ['Would be your 2nd time seeing Nova', 'Would be your 3rd time seeing Nova', 'Would be your 3rd time seeing Nova', 'Would be your first time seeing Echo', undefined])
})
