import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// When a favorite set comes back after its lineup changed (MIG-149, DEC-1014): only as the same performance without doubt, never moved to another
// one. Every case goes through public.set_show_lineup, as Edit Show, the importers and corrections by file do. Synthetic data only.

const id = (n) => `f1490000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2), ADMIN = id(3)
const [ALPHA, BETA, GAMMA, OLD, KEPT] = [11, 12, 13, 14, 15].map(id)
const NAMES = { [ALPHA]: 'Alpha', [BETA]: 'Beta', [GAMMA]: 'Gamma', [OLD]: 'Old Name', [KEPT]: 'Kept Name' }

export async function chosenSetIdentityChecks(db, ok) {
  const { q, one, member } = dbSession(db)
  await seedMembers(db, [{ id: ADA, email: 'identity-ada@example.test', name: 'Ada' }, { id: BEN, email: 'identity-ben@example.test', name: 'Ben' },
    { id: ADMIN, email: 'identity-admin@example.test', name: 'Admin' }], [ADMIN])
  for (const [artist, name] of Object.entries(NAMES)) await db.query('insert into public.artists (id, artist_name, is_active) values ($1, $2, false)', [artist, name])

  /** An act of the lineup: a new entry, or a kept one when it is given an entry id. */
  const act = (artist, extra = {}) => ({ name: NAMES[artist], artist_id: artist, position: 'Support', set_tag: '', b2b_group: null, ...extra })
  const entries = (show) => q('select id, billed_name, artist_id, set_tag, b2b_group from public.show_lineup where show_id = $1 order by slot', [show])
  const kept = async (show) => (await entries(show)).map((row) => ({ entry_id: row.id, name: row.billed_name, artist_id: row.artist_id, position: 'Support', set_tag: row.set_tag ?? '', b2b_group: row.b2b_group }))
  const lineup = (show, acts) => member(ADA, async () => {
    const { r } = await one('select lineup_revision r from public.shows where id = $1', [show])
    await one('select public.set_show_lineup($1, $2::jsonb, $3)', [show, JSON.stringify(acts), r])
  })
  let shows = 0
  /** A past show of its own with this lineup, where Ada chose the set at `at` (the places of its entries). */
  const chosen = async (acts, at) => {
    const show = id(1000 + ++shows)
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Night', now() - interval '5 days', '21:00', 'Hall', 'City')", [show])
    await lineup(show, acts)
    await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going')", [show, ADA, BEN])
    const there = await entries(show)
    await member(ADA, () => one('select public.save_set_of_the_night($1, $2::uuid[])', [show, at.map((n) => there[n].id)]))
    return show
  }
  const others = async (show) => (await member(BEN, () => q('select entry_ids from public.show_sets_of_the_night($1)', [show])))[0]?.entry_ids ?? null
  const own = async (show) => (await member(ADA, () => q('select entry_ids, state, label from public.show_sets_of_the_night($1)', [show])))[0]
  const waiting = async (show) => (await one('select count(*)::int n from private.departed_sets where show_id = $1', [show])).n
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, JSON.stringify(r)) } catch (error) { await db.exec('rollback').catch(() => {}); ok(title, false, error.stack ?? error.message) }
  }
  /** Shown to everybody, as exactly these entries, and nothing is left waiting. */
  const follows = async (show, at) => {
    const now = await entries(show), expected = at.map((n) => now[n].id).sort()
    const mine = await own(show), seen = await others(show)
    return (mine.state === 'current' && JSON.stringify(seen) === JSON.stringify(expected) && await waiting(show) === 0) || { mine, seen, expected }
  }
  /** Kept for its member, hidden from everybody else. */
  const hidden = async (show, before) => {
    const mine = await own(show), seen = await others(show)
    return (mine.state === 'lineup_changed' && seen === null && JSON.stringify(mine.entry_ids) === JSON.stringify(before)) || { mine, seen, before }
  }
  const without = (list, artist) => list.filter((entry) => entry.artist_id !== artist)

  await step('taken off and added again in one save: the choice follows, with the new spelling and the time it was made', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    const before = await one('select chosen_at, updated_at from public.sets_of_the_night where show_id = $1', [show])
    await lineup(show, [...without(await kept(show), ALPHA), act(ALPHA, { name: 'ALPHA!' })])
    const after = await one('select chosen_at, updated_at, label from public.sets_of_the_night where show_id = $1', [show])
    return after.label === 'ALPHA!' && String(before.chosen_at) === String(after.chosen_at) && String(before.updated_at) === String(after.updated_at) ? follows(show, [1]) : { before, after }
  })
  await step('taken off, and added again by a later save with others in between: hidden meanwhile, then it follows', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    await lineup(show, without(await kept(show), ALPHA))
    const gone = await hidden(show, was)
    if (gone !== true) return gone
    await lineup(show, [...await kept(show), act(GAMMA)])
    await lineup(show, [act(ALPHA), ...await kept(show)])
    return follows(show, [0])
  })
  await step('a member who had chosen their artists sees the artist again as before, and the choice with it', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 1)', [ADA, show])
    await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [ADA, show, (await entries(show))[0].id])
    await lineup(show, without(await kept(show), ALPHA))
    await lineup(show, [...await kept(show), act(ALPHA)])
    return follows(show, [1])
  })
  await step('a name without an artist record is no identity: the same spelling does not bring the choice back', async () => {
    const show = await chosen([act(null, { name: 'Local Opener' }), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    await lineup(show, (await kept(show)).filter((entry) => entry.name !== 'Local Opener'))
    await lineup(show, [...await kept(show), act(null, { name: 'Local Opener' })])
    return hidden(show, was)
  })
  await step('another set label is another set; so is a label where there was none', async () => {
    for (const [from, to] of [['Detox', ''], ['', 'Detox'], ['Detox', 'Sunrise']]) {
      const show = await chosen([act(ALPHA, { set_tag: from }), act(BETA)], [0])
      const { entry_ids: was } = await own(show)
      await lineup(show, [...without(await kept(show), ALPHA), act(ALPHA, { set_tag: to })])
      const result = await hidden(show, was)
      if (result !== true) return { from, to, result }
    }
    return true
  })
  await step('two sets that looked alike before: which of them came back is not guessed', async () => {
    const show = await chosen([act(ALPHA), act(ALPHA), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    await lineup(show, [...(await kept(show)).filter((entry) => entry.entry_id !== was[0]), act(ALPHA)])
    const beside = await hidden(show, was)
    if (beside !== true) return beside
    // Both go and one comes back: it may be either of them.
    const both = await chosen([act(ALPHA), act(ALPHA), act(BETA)], [0])
    const { entry_ids: first } = await own(both)
    await lineup(both, [...without(await kept(both), ALPHA), act(ALPHA)])
    return hidden(both, first)
  })
  await step('two of them come back: neither is taken, and it stays so when one of the two goes', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    await lineup(show, without(await kept(show), ALPHA))
    await lineup(show, [...await kept(show), act(ALPHA), act(ALPHA)])
    const two = await hidden(show, was)
    if (two !== true) return two
    await lineup(show, (await kept(show)).slice(0, 2))
    return hidden(show, was)
  })
  await step('the set that stood beside it does not take its place when its label is removed, in the same save or later', async () => {
    for (const together of [true, false]) {
      const show = await chosen([act(ALPHA), act(ALPHA, { set_tag: 'Detox' }), act(BETA)], [0])
      const { entry_ids: was } = await own(show)
      const rest = (await kept(show)).slice(1)
      if (!together) await lineup(show, rest)
      await lineup(show, rest.map((entry) => ({ ...entry, set_tag: '' })))
      const result = await hidden(show, was)
      if (result !== true) return { together, result }
    }
    return true
  })
  await step('a set that was added as something else is not the original once it is changed to look like it', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    await lineup(show, without(await kept(show), ALPHA))
    await lineup(show, [...await kept(show), act(ALPHA, { set_tag: 'Detox' })])
    await lineup(show, (await kept(show)).map((entry) => ({ ...entry, set_tag: '' })))
    return hidden(show, was)
  })
  await step('a back-to-back set follows when exactly its artists are back, one or both of them added again', async () => {
    for (const gone of [[ALPHA], [ALPHA, BETA]]) {
      const show = await chosen([act(ALPHA, { b2b_group: 1 }), act(BETA, { b2b_group: 1 }), act(GAMMA)], [0, 1])
      const rest = (await kept(show)).filter((entry) => !gone.includes(entry.artist_id))
      await lineup(show, rest.map((entry) => ({ ...entry, b2b_group: null })))
      if (await others(show) !== null) return { gone, shown: await others(show) }
      const back = (await kept(show)).map((entry) => (entry.artist_id === GAMMA ? entry : { ...entry, b2b_group: 7 }))
      await lineup(show, [...back.filter((entry) => entry.artist_id !== GAMMA), ...gone.map((artist) => act(artist, { b2b_group: 7 })), ...back.filter((entry) => entry.artist_id === GAMMA)])
      const result = await follows(show, [0, 1])
      if (result !== true) return { gone, result }
    }
    return true
  })
  await step('a pair that is split, gets a third artist or another partner is not the pair, and one artist who gets a partner is not the set alone', async () => {
    const pair = [act(ALPHA, { b2b_group: 1 }), act(BETA, { b2b_group: 1 })]
    for (const [name, start, at, next] of [
      ['alone', pair, [0, 1], [act(ALPHA)]], ['apart', pair, [0, 1], [act(ALPHA), act(BETA)]],
      ['three', pair, [0, 1], [...pair, act(GAMMA, { b2b_group: 1 })]], ['another partner', pair, [0, 1], [act(ALPHA, { b2b_group: 1 }), act(GAMMA, { b2b_group: 1 })]],
      ['a partner', [act(ALPHA)], [0], pair],
    ]) {
      const show = await chosen(start, at)
      const { entry_ids: was } = await own(show)
      await lineup(show, next)
      const result = await hidden(show, was)
      if (result !== true) return { name, result }
    }
    return true
  })
  await step('another artist in its place never inherits the choice', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    const { entry_ids: was } = await own(show)
    const list = await kept(show)
    await lineup(show, [{ ...list[0], name: 'Gamma', artist_id: GAMMA }, list[1]])
    return hidden(show, was)
  })
  await step('two artist records that are joined: a set on the lineup keeps its choice and follows under the kept record; one that was away meanwhile stays hidden', async () => {
    const there = await chosen([act(OLD), act(BETA)], [0]), away = await chosen([act(OLD), act(BETA)], [0])
    const { entry_ids: was } = await own(away)
    await lineup(away, without(await kept(away), OLD))
    await member(ADMIN, async () => {
      const { plan } = await one('select public.admin_artist_merge_preview($1, $2) plan', [OLD, KEPT])
      const { r } = await one('select public.admin_merge_artists($1, $2, $3) r', [OLD, KEPT, plan.digest])
      if (r.status !== 'merged') throw new Error(JSON.stringify(r))
    })
    if ((await own(there)).state !== 'current') return own(there)
    await lineup(there, [...without(await kept(there), KEPT), act(KEPT)])
    await lineup(away, [...await kept(away), act(KEPT)])
    const followed = await follows(there, [1])
    return followed === true ? hidden(away, was) : followed
  })
  await step('nothing is remembered without a waiting choice: not for a lineup nobody chose from, not after choosing again or removing', async () => {
    const show = await chosen([act(ALPHA), act(BETA)], [0])
    await lineup(show, without(await kept(show), BETA))
    const unchosen = await waiting(show)
    await lineup(show, [act(BETA)])
    const one_ = await waiting(show)
    await member(ADA, async () => one('select public.save_set_of_the_night($1, $2::uuid[])', [show, [(await entries(show))[0].id]]))
    await lineup(show, [...await kept(show), act(GAMMA)])
    const again = await waiting(show)
    const readable = await member(ADA, () => q('select 1 from private.departed_sets')).then(() => 'read', (error) => error.code)
    return (unchosen === 0 && one_ === 1 && again === 0 && readable === '42501') || { unchosen, one_, again, readable }
  })
}
