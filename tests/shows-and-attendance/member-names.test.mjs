// Who is who on a large community (Bundle 05): the names a page needs come in a few reads side by side, never in small groups one after another, and
// they are the same names whatever way they were read. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve(specifier, context, next) { const stubbed = stubResolution({ 'server-only': '' }, specifier); return stubbed ?? next(specifier, context) } })
const { memberDirectory, readAttendanceMembers } = await import('../../lib/statistics-read.ts')
const { fetchRsvpMemberIdentities } = await import('../../lib/rsvp-display.ts')
const { readShowGuests } = await import('../../lib/show-guests.server.ts')

const id = (n) => `m${String(n).padStart(5, '0')}`
const people = (count) => Array.from({ length: count }, (_, n) => ({ id: id(n), display_name: `Member ${n}`, username: `member${n}`, avatar_url: null }))
const answers = (ids) => ids.map((user_id) => ({ user_id }))

/**
 * A session client over one table. `most`: the rows it serves at once. `reads`: what was asked, with the reads that were under way at the same time.
 * `change(rows, reads)`: the table as it stands for the next read.
 */
function client(rows, { most = 1000, change = (now) => now, fail = () => false } = {}) {
  const reads = []
  let open = 0
  const db = { from(table) {
    let within = null, from = 0, to = Infinity
    const query = {
      select: () => query, order: () => query, overrideTypes: () => query,
      in(_column, ids) { within = new Set(ids); return query },
      range(a, b) { from = a; to = b; return query },
      then(resolve) {
        open += 1
        const read = { table, ids: within?.size ?? null, from, beside: open }
        const now = change(rows, reads.length)
        reads.push(read)
        setTimeout(() => {
          open -= 1
          if (fail(read)) return resolve({ data: null, count: null, error: { message: 'unavailable' } })
          const found = now.filter((row) => !within || within.has(row.id ?? row.show_id))
          resolve({ data: found.slice(from, Math.min(to + 1, from + most)), count: found.length, error: null })
        }, 1)
      },
    }
    return query
  } }
  return { db, reads }
}
const names = (members) => [...members].map(([key, member]) => [key, member.display_name]).sort()
const expected = (ids) => ids.map((key) => [key, `Member ${Number(key.slice(1))}`]).sort()

test('up to 1,000 members one read answers everybody, and nobody is asked for twice', async () => {
  for (const count of [3, 500, 1000]) {
    const { db, reads } = client(people(count))
    void memberDirectory(db)
    const wanted = people(count).map((one) => one.id)
    assert.deepEqual(names(await readAttendanceMembers(db, answers([...wanted, wanted[0], 'gone', null]))), expected(wanted))
    await readAttendanceMembers(db, answers(['gone']))
    assert.equal(reads.length, 1, `${count} members`)
  }
})

test('above that, a page that needs many reads the rest of the community side by side; one that needs a few looks them up', async () => {
  const { db, reads } = client(people(3044))
  const all = people(3044).map((one) => one.id)
  const [first, second] = await Promise.all([readAttendanceMembers(db, answers(all)), readAttendanceMembers(db, answers(all.slice(500)))])
  assert.deepEqual(names(first), expected(all))
  assert.deepEqual(names(second), expected(all.slice(500)))
  assert.deepEqual(reads.map(({ from, ids }) => [from, ids]), [[0, null], [1000, null], [2000, null], [3000, null]], 'once for both')
  assert.deepEqual(reads.slice(1).map(({ beside }) => beside), [1, 2, 3], 'together, after the first said how many there are')

  const few = client(people(3044))
  const wanted = [id(5), id(1500), id(3000)]
  assert.deepEqual(names(await readAttendanceMembers(few.db, answers(wanted))), expected(wanted))
  assert.deepEqual(few.reads.map(({ ids }) => ids), [null, 2], 'only the two who were not on the first page')
})

test('a server that serves fewer rows at once is followed', async () => {
  const { db, reads } = client(people(2000), { most: 400 })
  const all = people(2000).map((one) => one.id)
  assert.deepEqual(names(await readAttendanceMembers(db, answers(all))), expected(all))
  assert.deepEqual(reads.map(({ from }) => from), [0, 400, 800, 1200, 1600])
})

test('somebody who joins or leaves between two pages costs nobody their name', async () => {
  const everyone = people(2500)
  for (const [name, change] of [
    ['one left', (now, turn) => (turn === 0 ? now : now.filter(({ id: key }) => key !== id(3)))],
    ['one joined', (now, turn) => (turn === 0 ? now : [{ id: 'm00000a', display_name: 'New', username: 'new', avatar_url: null }, ...now].sort((a, b) => (a.id < b.id ? -1 : 1)))],
  ]) {
    const { db } = client(everyone, { change })
    const wanted = everyone.map((one) => one.id).filter((key) => key !== id(3))
    assert.deepEqual(names(await readAttendanceMembers(db, answers(wanted))), expected(wanted), name)
  }
})

test('without the first page the members are looked up, and a failed page is an error, never missing names', async () => {
  const lost = client(people(150), { fail: ({ ids }) => ids === null })
  const all = people(150).map((one) => one.id)
  assert.deepEqual(names(await readAttendanceMembers(lost.db, answers(all))), expected(all))
  const broken = client(people(3000), { fail: ({ from }) => from === 2000 })
  await assert.rejects(readAttendanceMembers(broken.db, answers(people(3000).map((one) => one.id))), /Could not load complete statistics/)
})

test('the answers of one show and the guests of many shows are read side by side too', async () => {
  const one = client(people(950))
  const rows = people(950).map((member) => ({ user_id: member.id, name: null, status: 'going' }))
  assert.equal((await fetchRsvpMemberIdentities(one.db, rows)).size, 950)
  assert.deepEqual([one.reads.length, Math.max(...one.reads.map(({ beside }) => beside))], [10, 4])

  const shows = Array.from({ length: 450 }, (_, n) => ({ show_id: `s${n}`, user_id: 'me', guests: n }))
  const guests = client(shows)
  const counts = await readShowGuests(guests.db, shows.map((show) => show.show_id))
  assert.deepEqual([counts.size, counts.get('s449').get('me')], [450, 449])
  assert.deepEqual([guests.reads.length, Math.max(...guests.reads.map(({ beside }) => beside))], [5, 4])
})
