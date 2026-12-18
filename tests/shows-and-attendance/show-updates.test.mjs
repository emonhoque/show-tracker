// What a screen with a list of shows does after the member's RSVP or ticket is saved (lib/show-client.ts): patch the
// show, apply afterRsvp, re-read the community attendance. Synthetic data; fetch is replaced and nothing leaves the process.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { showUpdates } = await import('../../lib/show-client.ts')

const rsvps = { going: [], maybe: [], not_going: [] }
const secured = { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true }
const card = (id, extra = {}) => ({ id, myStatus: 'going', myTicket: secured, ...extra })

function screen(t, { reread = rsvps, narrowTickets = false } = {}) {
  const shows = [card('a'), card('b')]
  const stored = {}
  const reads = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    reads.push(String(url))
    return reread ? Response.json(reread) : new Response('{}', { status: 500 })
  })
  t.mock.method(console, 'error', () => {})
  const apply = (showId, change) => { const i = shows.findIndex((show) => show.id === showId); shows[i] = change(shows[i]) }
  const ticketApplied = []
  const updates = showUpdates({
    patchShow: apply,
    ...(narrowTickets ? { patchSavedTicket: (showId, change) => { ticketApplied.push(showId); apply(showId, change) } } : {}),
    storeAttendance: (showId, value) => { stored[showId] = value },
  })
  return { shows, stored, reads, updates, ticketApplied }
}

test('an RSVP patches the show, resets the ticket on Not Going and re-reads the attendance of that show only', async (t) => {
  const view = screen(t)
  await view.updates.updateRsvp('a', 'not_going')
  assert.equal(view.shows[0].myStatus, 'not_going')
  assert.deepEqual(view.shows[0].myTicket, { ...secured, status: null, questionResolved: false }, 'DEC-129: status and question reset')
  assert.equal(view.shows[1].myStatus, 'going', 'other shows are untouched')
  assert.deepEqual(view.reads, ['/api/rsvps/a'])
  assert.deepEqual(view.stored, { a: rsvps })
  await view.updates.updateRsvp('a', 'maybe')
  assert.equal(view.shows[0].myStatus, 'maybe')
  await view.updates.updateRsvp('b', null)
  assert.equal(view.shows[1].myStatus, null, 'clearing the RSVP')
  assert.deepEqual(view.shows[1].myTicket, secured, 'clearing keeps the ticket')
})

test('a screen can derive more from the answer, after the ticket rule has run', async (t) => {
  const view = screen(t)
  view.shows[0].seenByMe = true
  await view.updates.updateRsvp('a', 'not_going', (show) => ({ ...show, seenByMe: false }))
  assert.equal(view.shows[0].seenByMe, false)
  assert.equal(view.shows[0].myTicket.status, null)
})

test('a saved ticket replaces the member\'s copy, re-reads attendance and leaves the RSVP alone', async (t) => {
  const view = screen(t)
  const saved = { ...secured, status: 'not_secured' }
  await view.updates.updateTicket('b', saved)
  assert.deepEqual(view.shows[1].myTicket, saved)
  assert.equal(view.shows[1].myStatus, 'going')
  assert.deepEqual(view.reads, ['/api/rsvps/b'])
})

test('a screen can narrow where a saved ticket is applied (the Shows page: upcoming shows only), RSVPs still use patchShow', async (t) => {
  const view = screen(t, { narrowTickets: true })
  await view.updates.updateTicket('a', { ...secured, status: 'not_secured' })
  await view.updates.updateRsvp('a', 'maybe')
  assert.deepEqual(view.ticketApplied, ['a'], 'only the ticket goes through the narrower target')
  assert.equal(view.shows[0].myStatus, 'maybe')
})

test('a failed re-read keeps the patch and stores nothing', async (t) => {
  const view = screen(t, { reread: null })
  await view.updates.updateRsvp('a', 'going')
  assert.equal(view.shows[0].myStatus, 'going')
  assert.deepEqual(view.stored, {})
  assert.deepEqual(view.reads, ['/api/rsvps/a'])
})
