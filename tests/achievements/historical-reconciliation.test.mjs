// Bundle 2 (DEC-358): historical achievement reconciliation. Pure rules only; the database behaviour (MIG-055, the writer,
// notifications, retries) is in tests/db/features/historical-reconciliation-database.mjs. All data is synthetic.
//   B-90 requirements 1 to 4 and verification cases BV-1 to BV-5, the claim-order permutation (BV-3), which awards are
//   history and which are live, and which awards the double-count archive may take (requirement 6).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

const { approvedLinks, goingPeople } = await import('../../lib/achievements/going.ts')
const { qualifications, LEGACY_PREFIX } = await import('../../lib/achievements/rules.ts')
const { doubleCountedAwards, retrospectiveEditions, editionId } = await import('../../lib/achievements/history.ts')
const { COUNTING_DEPENDENT_KEYS, ACTIVE_DEFINITIONS } = await import('../../lib/achievements/catalogue.ts')

// ---- A tiny world --------------------------------------------------------------------------------------------------

const day = (n) => `2026-${String(1 + Math.floor((n - 1) / 25)).padStart(2, '0')}-${String(1 + ((n - 1) % 25)).padStart(2, '0')}`
const show = (n) => ({ id: `show-${String(n).padStart(3, '0')}`, n })

/**
 * What the evaluator would see for `member`: every show they are Going to, the people Going there counted through the
 * pinned identities and links, exactly as lib/badges.ts builds it.
 */
function qualificationsFor(member, world, links = {}) {
  const going = goingPeople(world.rsvps, world.identities, links)
  const shows = world.shows.filter((s) => world.rsvps.some((r) => r.show_id === s.id && r.user_id === member)).map((s) => ({
    id: s.id, startsAt: `${day(s.n)}T23:00:00Z`, date: day(s.n), time: '20:00', venueKey: `v${s.n}`, venueId: null, cityKey: 'city:x',
    groupId: null, groupType: null, artists: [],
    going: new Set([member, ...(going.get(s.id)?.people ?? [])]), unnamedGoing: going.get(s.id)?.unnamed ?? 0,
  }))
  return qualifications({ userId: member, shows, groups: new Map(), merch: [], secrets: [] })
}
const editions = (q) => new Set(q.map((x) => editionId(x.key, x.scopeYear)))
const rsvp = (n, who) => ({ id: `r-${n}-${who}`, show_id: show(n).id, user_id: who.startsWith('u:') ? who : null, name: who.startsWith('u:') ? null : who })
const identity = (name, user_id = null) => ({ id: `id-${name}`, legacy_name: name, user_id })

// ---- B-90 requirement 1: only verified equivalence links people -------------------------------------------------------

test('BV-5: a mapping links only through an invitation an account used and that was not revoked', () => {
  const mappings = [
    { legacy_identity_id: 'id-used', invitation_id: 'inv-used' },
    { legacy_identity_id: 'id-revoked', invitation_id: 'inv-revoked' },
    { legacy_identity_id: 'id-unused', invitation_id: 'inv-unused' },
    { legacy_identity_id: 'id-two', invitation_id: 'inv-a' },
    { legacy_identity_id: 'id-two', invitation_id: 'inv-b' },
    { legacy_identity_id: 'id-same', invitation_id: 'inv-a' },
    { legacy_identity_id: 'id-same', invitation_id: 'inv-a2' },
  ]
  const invitations = [
    { id: 'inv-used', used_by: 'u:1', revoked_at: null },
    { id: 'inv-revoked', used_by: 'u:2', revoked_at: '2026-01-01T00:00:00Z' },
    { id: 'inv-unused', used_by: null, revoked_at: null },
    { id: 'inv-a', used_by: 'u:3', revoked_at: null },
    { id: 'inv-b', used_by: 'u:4', revoked_at: null },
    { id: 'inv-a2', used_by: 'u:3', revoked_at: null },
  ]
  const links = approvedLinks(mappings, invitations)
  assert.deepEqual([...links].sort(), [['id-same', 'u:3'], ['id-used', 'u:1']])
  assert.equal(links.has('id-revoked'), false, 'a revoked invitation links nobody')
  assert.equal(links.has('id-unused'), false, 'an invitation nobody used links nobody')
  assert.equal(links.has('id-two'), false, 'an identity mapped to two different accounts is ambiguous and links nobody')
  assert.deepEqual(approvedLinks([], []), new Map())
})

test('BV-4: an identity with no verified link is a distinct person, whatever its name resembles', () => {
  const rows = [rsvp(1, 'u:ann'), rsvp(1, 'Ann Legacy'), rsvp(1, 'ann'), rsvp(1, 'Ann Legacy ')]
  const identities = [identity('Ann Legacy'), identity('ann'), identity('Ann Legacy ')]
  const people = goingPeople(rows, identities).get(show(1).id)
  assert.equal(people.people.size, 4, 'the account and three identities stay four people')
  assert.equal(people.unnamed, 0)
  const withUnknownName = goingPeople([rsvp(1, 'Nobody Seeded')], []).get(show(1).id)
  assert.deepEqual([withUnknownName.people.size, withUnknownName.unnamed], [0, 1], 'an unmapped name is only a head count')
})

// ---- B-90 requirements 2 and 3, BV-1 --------------------------------------------------------------------------------

test('BV-1: an account and its own approved, not yet claimed identity are one person', () => {
  // Ann (account) and her identity were Going to the same five shows, nobody else was.
  const world = {
    shows: [1, 2, 3, 4, 5].map(show),
    rsvps: [1, 2, 3, 4, 5].flatMap((n) => [rsvp(n, 'u:ann'), rsvp(n, 'Ann Legacy')]),
    identities: [identity('Ann Legacy')],
  }
  const separate = editions(qualificationsFor('u:ann', world))
  assert.ok(separate.has(editionId('dynamic_duo', null)), 'counted twice, Ann has five shows with "another member": herself')
  assert.ok(!separate.has(editionId('solo_adventurer', 2026)), 'and is never alone')

  const approved = editions(qualificationsFor('u:ann', world, { approved: new Map([['id-Ann Legacy', 'u:ann']]) }))
  const claimed = editions(qualificationsFor('u:ann', { ...world, identities: [identity('Ann Legacy', 'u:ann')] }))
  for (const linked of [approved, claimed]) {
    assert.ok(!linked.has(editionId('dynamic_duo', null)), 'no pair with herself')
    assert.ok(linked.has(editionId('solo_adventurer', 2026)), 'Flying Solo is earned where Ann was otherwise alone')
  }
  assert.deepEqual([...approved].sort(), [...claimed].sort(), 'approved and claimed give the same result (requirement 2)')
})

test('requirement 3: counting never changes a row', () => {
  const rows = [rsvp(1, 'u:ann'), rsvp(1, 'Ann Legacy')]
  const before = JSON.stringify(rows)
  const identities = [identity('Ann Legacy')]
  goingPeople(rows, identities, { approved: new Map([['id-Ann Legacy', 'u:ann']]) })
  goingPeople(rows, identities, { separate: true })
  assert.equal(JSON.stringify(rows), before)
  assert.equal(identities[0].user_id, null)
})

// ---- History versus live ---------------------------------------------------------------------------------------------

const q = (key, scopeYear = null) => ({ key, scopeYear, achievedOn: '2026-01-01', evidence: {} })

test('DEC-362: an award is history only when carried-over records alone earn it and V2 records alone do not; any other is live', () => {
  // Carried-over records alone earn five shows and the fan award; V2 records alone earn the first show; together they reach ten.
  const historical = [q('shows_5'), q('first_show'), q('artist_fan', 2025)]
  const native = [q('first_show')]
  assert.deepEqual([...retrospectiveEditions(historical, native)].sort(), [editionId('artist_fan', 2025), editionId('shows_5', null)].sort())
  assert.ok(!retrospectiveEditions(historical, native).has(editionId('shows_10', null)), 'ten needed a V2 record: live although history contributes')
  assert.ok(!retrospectiveEditions(historical, native).has(editionId('first_show', null)), 'V2 records alone earn it: live')
  assert.equal(retrospectiveEditions(null, native).size, 0, 'a member without carried-over records has no history: every award is live')
  assert.equal(retrospectiveEditions(historical, historical).size, 0, 'everything V2 records earn by themselves is live, even when found during a reconciliation')
  assert.equal(retrospectiveEditions([], native).size, 0)
  // The same inputs give the same answer however often or late they are evaluated, and in whatever order identities were claimed.
  assert.deepEqual([...retrospectiveEditions([...historical].reverse(), native)].sort(), [...retrospectiveEditions(historical, native)].sort())
})

// ---- B-90 requirement 6: what the archive may take --------------------------------------------------------------------

test('the archive takes only counting-dependent awards that the same records support only when counted twice', () => {
  const held = (key, year = null) => ({ badge_key: key, scope_year: year, unlocked_at: '2026-02-01T00:00:00Z', metadata: null })
  const heldAll = [held('the_crew'), held('squad_goals', 2026), held('dynamic_duo'), held('solo_adventurer', 2026), held('shows_10'),
    held('social_butterfly', 2026), held('inseparable')]
  const unlinked = [q('the_crew'), q('squad_goals', 2026), q('dynamic_duo'), q('solo_adventurer', 2026), q('shows_10'), q('social_butterfly', 2026), q('inseparable')]
  const linked = [q('squad_goals', 2026), q('shows_10'), q('inseparable')] // the crew, the duo and the butterfly no longer qualify
  const taken = doubleCountedAwards(heldAll, linked, unlinked).map((r) => `${r.badge_key}:${r.scope_year ?? ''}`)
  assert.deepEqual(taken.sort(), ['dynamic_duo:', 'social_butterfly:2026', 'the_crew:'])
  // A key outside the counting-dependent set is never taken, however the evaluations differ.
  assert.deepEqual(doubleCountedAwards([held('shows_10'), held('solo_adventurer', 2026)], [], unlinked), [])
  // An award that does not qualify even when counted twice is not a double count: the records changed, it stays (permanence).
  assert.deepEqual(doubleCountedAwards([held('the_crew')], [], []), [])
  // An award that still qualifies once counted correctly stays.
  assert.deepEqual(doubleCountedAwards([held('the_crew')], [q('the_crew')], [q('the_crew')]), [])
  // Editions are exact: a different scope year is a different edition.
  assert.deepEqual(doubleCountedAwards([held('squad_goals', 2025)], [q('squad_goals', 2026)], [q('squad_goals', 2025)]).length, 1)
})

test('the archive key list is exactly the five counting-dependent achievements, in the catalogue and in MIG-055', () => {
  assert.deepEqual([...COUNTING_DEPENDENT_KEYS].sort(), ['dynamic_duo', 'inseparable', 'social_butterfly', 'squad_goals', 'the_crew'])
  const known = new Set(ACTIVE_DEFINITIONS.map((d) => d.key))
  for (const key of COUNTING_DEPENDENT_KEYS) assert.ok(known.has(key), `${key} is an active definition`)
  const sql = readFileSync(chainFile('20261210150000_historical_reconciliation.sql'), 'utf8')
  const listed = [...sql.match(/select p_key in \(([^)]*)\)/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  assert.deepEqual(listed.sort(), [...COUNTING_DEPENDENT_KEYS].sort())
  // Flying Solo can only be missed through a double count, never earned through one, so it is never archived.
  assert.ok(!COUNTING_DEPENDENT_KEYS.includes('solo_adventurer'))
})

// ---- BV-3: claim order independence ---------------------------------------------------------------------------------

test('BV-3: every order of evaluations, approvals and reconciliations ends with the same counting-dependent awards', () => {
  // Three accounts, two identities that belong to accounts A and B, and two identities nobody has claimed. At each of six
  // shows all of them are Going, so before any link A and B are each counted twice (as an account and as an identity).
  const world = {
    shows: [1, 2, 3, 4, 5, 6].map(show),
    rsvps: [1, 2, 3, 4, 5, 6].flatMap((n) => ['u:A', 'u:B', 'u:C', 'LA', 'LB', 'LD', 'LE'].map((who) => rsvp(n, who))),
    identities: [identity('LA'), identity('LB'), identity('LD'), identity('LE')],
  }
  const members = ['u:A', 'u:B', 'u:C']
  const owner = { 'id-LA': 'u:A', 'id-LB': 'u:B' }
  const events = ['eval:u:A', 'eval:u:B', 'eval:u:C', 'link:id-LA', 'link:id-LB']

  const permutations = (items) => items.length <= 1 ? [items] : items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]))
  const counting = new Set(COUNTING_DEPENDENT_KEYS)
  const only = (editionsSet) => new Set([...editionsSet].filter((id) => counting.has(id.split('|')[0])))

  // The truth: everything verified, evaluated from scratch.
  const allLinked = { approved: new Map(Object.entries(owner)) }
  const truth = Object.fromEntries(members.map((m) => [m, only(editions(qualificationsFor(m, world, allLinked)))]))
  // And the world before any link, to prove the test can fail: the double count really does earn something.
  const before = Object.fromEntries(members.map((m) => [m, only(editions(qualificationsFor(m, world)))]))
  assert.ok([...before['u:A']].some((id) => !truth['u:A'].has(id)), 'A earns a counting-dependent award only through the double count')
  assert.ok([...before['u:C']].some((id) => !truth['u:C'].has(id)), 'so does the co-attendee C')

  const orders = permutations(events)
  assert.equal(orders.length, 120)
  for (const order of orders) {
    const linked = new Map()
    const held = Object.fromEntries(members.map((m) => [m, new Set()]))
    const evaluate = (m, archive) => {
      const now = qualificationsFor(m, world, { approved: linked })
      for (const id of editions(now)) if (counting.has(id.split('|')[0])) held[m].add(id) // insert only
      if (archive && linked.size) {
        const heldRows = [...held[m]].map((id) => { const [key, year] = id.split('|'); return { badge_key: key, scope_year: year ? Number(year) : null, unlocked_at: '', metadata: null } })
        const gone = doubleCountedAwards(heldRows, now, qualificationsFor(m, world, { separate: true }))
        for (const row of gone) held[m].delete(editionId(row.badge_key, row.scope_year))
      }
    }
    for (const event of order) {
      if (event.startsWith('eval:')) evaluate(event.slice(5), false)
      else {
        const id = event.slice(5)
        linked.set(id, owner[id])
        // The reconciliation of a completed claim: the claimant and every co-attendee, archive on.
        for (const m of members) evaluate(m, true)
      }
    }
    for (const m of members) evaluate(m, true) // the next opportunity (a later visit): nothing may change
    for (const m of members) {
      assert.deepEqual([...held[m]].sort(), [...truth[m]].sort(), `${order.join(' > ')}: ${m}`)
    }
  }
})

test('a legacy prefix never reaches a member-facing value: the rules only see opaque keys', () => {
  const people = goingPeople([rsvp(1, 'Ann Legacy')], [identity('Ann Legacy')]).get(show(1).id)
  assert.deepEqual([...people.people], [`${LEGACY_PREFIX}id-Ann Legacy`])
})
