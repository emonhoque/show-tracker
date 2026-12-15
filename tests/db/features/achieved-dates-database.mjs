import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// Achieved-date corrections (MIG-042) inside the canonical database suite: only the date, evidence and rule of a held award
// change; the epoch, privileges and notifications. All data is synthetic.

const ALEX = 'a1500000-0000-4000-8000-000000000001'
const BEA = 'a1500000-0000-4000-8000-000000000002'
const OUTSIDER = 'a1500000-0000-4000-8000-0000000000ff' // signed in, no profile
const PEOPLE = [{ id: ALEX, email: 'm15-0@example.test', name: 'Alex Fifteen' }, { id: BEA, email: 'm15-1@example.test', name: 'Bea Fifteen' }]

export async function achievedDateChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db)
  await seedMembers(db, PEOPLE)

  // -- Achieved-date corrections -------------------------------------------------------------------------------------
  const epoch = () => server(async () => (await one('select public.read_badge_input_epoch() e')).e)
  await q(`insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ($1, 'shows_5', null, '2026-03-01T00:00:00Z', '{"v":1,"achievedOn":"2026-02-20","evidence":{"shows":[]},"rule":"shows_5@1","origin":"rsvp"}'),
    ($1, 'yearly_warrior', 2024, '2025-01-02T00:00:00Z', null),
    ($2, 'shows_5', null, '2026-03-01T00:00:00Z', '{"v":1,"achievedOn":"2026-02-20","evidence":{},"rule":"shows_5@1","origin":"rsvp"}')`, [ALEX, BEA])
  const rows = async (user) => q('select badge_key, scope_year, unlocked_at, metadata from public.user_badges where user_id = $1 order by badge_key', [user])
  const correct = (user, list, at) => server(async () => (await one('select public.correct_badge_dates($1, $2, $3) e', [user, at, JSON.stringify(list)])).e)
  const beaBefore = JSON.stringify(await rows(BEA))
  const stale = await epoch()
  await q('update public.venues set city = city where false')
  ok('a stale epoch writes nothing and returns null', await correct(ALEX, [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: [] }, rule: 'shows_5@1' }], stale) === null &&
    (await rows(ALEX))[0].metadata.achievedOn === '2026-02-20')
  const before = await rows(ALEX)
  const next = await correct(ALEX, [
    { badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: ['a1500000-0000-4000-8000-0000000000aa'] }, rule: 'shows_5@1' },
    { badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: '2024-11-30', evidence: { shows: [] }, rule: 'yearly_warrior@1' },
    { badge_key: 'not_held', scope_year: null, achievedOn: '2024-01-01', evidence: {}, rule: 'not_held@1' },
  ], await epoch())
  const after = await rows(ALEX)
  ok('a correction changes only the achieved date, evidence and rule; key, scope, recorded date and origin stay',
    after.length === before.length && after[0].badge_key === 'shows_5' && after[0].metadata.achievedOn === '2025-12-01' &&
    after[0].metadata.origin === 'rsvp' && after[0].unlocked_at.getTime() === before[0].unlocked_at.getTime() &&
    after[1].metadata.achievedOn === '2024-11-30' && after[1].unlocked_at.getTime() === before[1].unlocked_at.getTime())
  ok('an award recorded without version 1 metadata gains it as backfill, so it is never announced', after[1].metadata.v === 1 && after[1].metadata.origin === 'backfill')
  ok('a correction for an edition the member does not hold creates nothing; another member is untouched',
    after.every((r) => r.badge_key !== 'not_held') && JSON.stringify(await rows(BEA)) === beaBefore)
  ok('the call returns the epoch after its own write, which the award writer then accepts', typeof next === 'string' && next === await epoch())
  ok('a repeated identical correction changes nothing (idempotent)', await correct(ALEX, [
    { badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: ['a1500000-0000-4000-8000-0000000000aa'] }, rule: 'shows_5@1' },
  ], await epoch()) !== null && JSON.stringify(await rows(ALEX)) === JSON.stringify(after))
  // A withdrawal (current records no longer support the stored date) clears only the date and evidence of a dated
  // version 1 award; it never adds version 1 metadata, never touches the recorded date or origin, and is idempotent.
  await q(`insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ($1, 'first_merch', null, '2026-03-01T00:00:00Z', null)`, [ALEX])
  const beforeWithdrawal = await rows(ALEX)
  await correct(ALEX, [
    { badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: null, evidence: {}, rule: 'yearly_warrior@1', withdraw: true },
    { badge_key: 'first_merch', scope_year: null, achievedOn: null, evidence: {}, rule: 'first_merch@1', withdraw: true },
  ], await epoch())
  const withdrawn = await rows(ALEX)
  const warrior = (list) => list.find((r) => r.badge_key === 'yearly_warrior')
  ok('a withdrawal clears the achieved date and evidence, keeping version, origin, key, scope and recorded date',
    warrior(withdrawn).metadata.achievedOn === null && JSON.stringify(warrior(withdrawn).metadata.evidence) === '{}' &&
    warrior(withdrawn).metadata.v === 1 && warrior(withdrawn).metadata.origin === 'backfill' && warrior(withdrawn).scope_year === 2024 &&
    warrior(withdrawn).unlocked_at.getTime() === warrior(beforeWithdrawal).unlocked_at.getTime(), JSON.stringify(warrior(withdrawn)))
  ok('a withdrawal never gives an undated legacy award version 1 metadata, and leaves every other award as it was',
    withdrawn.find((r) => r.badge_key === 'first_merch').metadata === null &&
    JSON.stringify(withdrawn.filter((r) => r.badge_key !== 'yearly_warrior')) === JSON.stringify(beforeWithdrawal.filter((r) => r.badge_key !== 'yearly_warrior')))
  await correct(ALEX, [{ badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: null, evidence: { shows: [] }, rule: 'yearly_warrior@1', withdraw: true }], await epoch())
  ok('withdrawing an already undated award changes nothing', JSON.stringify(await rows(ALEX)) === JSON.stringify(withdrawn))
  await correct(ALEX, [{ badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: '2024-11-30', evidence: {}, rule: 'yearly_warrior@1' }], await epoch())
  ok('records that support a date again restore it through an ordinary correction', warrior(await rows(ALEX)).metadata.achievedOn === '2024-11-30')
  await q("delete from public.user_badges where user_id = $1 and badge_key = 'first_merch'", [ALEX])

  const refusals = await Promise.all([
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: null, evidence: {}, rule: 'r' }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: {}, rule: 'r', withdraw: true }],
    [{ badge_key: 'shows_5', scope_year: null, evidence: {}, rule: 'r', withdraw: true }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: null, evidence: {}, rule: 'r', withdraw: 'yes' }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-13-01', evidence: {}, rule: 'r' }],
    [{ badge_key: 'shows_5', scope_year: null, evidence: {}, rule: 'r' }],
    'not a list',
  ].map(async (list) => (await failure(async () => correct(ALEX, list, await epoch())))?.code))
  ok('an unknown, malformed or missing date is refused (22023) unless the entry is an explicit withdrawal with a null date',
    refusals.every((c) => c === '22023'), refusals.join())
  const outsider = await failure(async () => correct(OUTSIDER, [], await epoch()))
  const memberCall = await failure(() => member(ALEX, () => q("select public.correct_badge_dates($1, '1', '[]')", [ALEX])))
  ok('only the server role may correct, and only for a member', outsider?.code === '42501' && memberCall?.code === '42501')
  const delivered = await member(ALEX, async () => (await one('select public.claim_badge_notifications() c')).c)
  ok('dating history announces nothing new: only the award that was always version 1 and unseen is delivered',
    delivered.items.map((i) => i.badge_key).join() === 'shows_5', JSON.stringify(delivered.items))
}
