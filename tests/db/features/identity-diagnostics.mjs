// Checks supabase/diagnostics/identity-reconciliation.sql against a freshly built database with synthetic rows shaped
// like an import (and a few deliberate defects). Part of the canonical database test.
import { readFileSync } from 'node:fs'
import '../../helpers/app/load-app-typescript.mjs'

const REPORT = readFileSync(new URL('../../../supabase/diagnostics/identity-reconciliation.sql', import.meta.url), 'utf8')

const uid = (n) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => `b1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const artist = (n) => `c1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const spotify = (letter) => letter.repeat(22)

// Names that exercise every step of the application's name key.
const NAMES = ['  The   Larks ', 'Åsa Berg', 'Åsa Berg', 'DJ Sable', 'Moth　Choir', 'Tin Parade﻿', 'ÆGIR ÞÓRSSON', '東京  クラブ']

export async function identityDiagnosticChecks(db, ok) {
  const { normalizedArtistName } = await import('../../../lib/artist-attendance.ts')
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const report = async () => {
    await db.exec('begin transaction read only')
    try { return await q(REPORT) } finally { await db.exec('rollback') }
  }

  const empty = await report()
  ok('identity report runs read-only on an empty database and returns only zero totals',
    empty.length === 8 && empty.every((row) => row.finding === 'summary' && Number(row.occurrences) === 0))

  await db.exec(`set session_replication_role = replica;
    insert into auth.users (id, email) values ('${uid(1)}', 'one@example.test'), ('${uid(2)}', 'two@example.test');
    insert into public.profiles (id, display_name) values ('${uid(1)}', 'Account One'), ('${uid(2)}', 'Rowan');
    set session_replication_role = origin;`)
  const identities = [
    [1, 'Aurora Vale', spotify('A'), null], [2, 'Echo', spotify('E'), null], [3, 'Echo', spotify('F'), null],
    [4, 'DJ Nova', spotify('N'), null], [5, 'Glass Pilot', spotify('G'), null],
    [6, 'Glass-Pilot', null, `https://open.spotify.com/artist/${spotify('G')}`],
  ]
  for (const [n, name, spotifyId, url] of identities) {
    await db.query('insert into public.artists (id, artist_name, spotify_id, spotify_url, is_active) values ($1, $2, $3, $4, false)', [artist(n), name, spotifyId, url])
  }

  /** `entries`: [billed name, identity number, Spotify ID stored in the JSON]. `rows` false leaves show_lineup empty. */
  const addShow = async (n, entries, rows = true) => {
    const json = entries.map(([name, a, id]) => ({ artist: name.trim(), position: 'Support', spotify_id: id ?? '', ...(a ? { artist_id: artist(a) } : {}) }))
    await db.query('insert into public.shows (id, title, date_time, time_local, venue, show_artists) values ($1, $2, $3, $4, $5, $6)',
      [show(n), `Night ${n}`, `2025-0${n}-10T23:00:00Z`, '19:00', 'Pier 9', JSON.stringify(json)])
    if (!rows) return
    for (const [slot, [name, a]] of entries.entries()) {
      await db.query('insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, $2, $3, $4, $5)',
        [show(n), slot, name.trim(), 'Support', a ? artist(a) : null])
    }
  }
  await addShow(1, [['Aurora Vale', 1, spotify('A')], ['aurora  vale'], ['The Larks'], ['THE LARKS'], ['Echo'], ['D.J. Nova']])
  await addShow(2, [['Billed Otherwise', null, spotify('N')], ['Local Act', null, spotify('Z')], ['Pair', null, spotify('X')], ['Glass Pilot', 5, spotify('A')]])
  await addShow(3, [['Pair', null, spotify('Y')], ['Aurora Vale', 1, spotify('A')]], false)
  await addShow(4, [['Aurora Vale', 1, spotify('A')]])
  await addShow(5, NAMES.map((name) => [name]))

  await db.exec(`
    insert into public.legacy_identities (legacy_name, user_id, claimed_at) values
      ('Sam', null, null), ('sam ', null, null), ('rowan', null, null), ('Old Alex', '${uid(1)}', now());
    insert into public.rsvps (show_id, name, status) values
      ('${show(1)}', 'Sam', 'going'), ('${show(1)}', 'sam ', 'going'), ('${show(2)}', 'rowan', 'going'),
      ('${show(1)}', 'Old Alex', 'going'), ('${show(2)}', 'Old Alex', 'going'), ('${show(4)}', 'Old Alex', 'going');
    insert into public.rsvps (show_id, user_id, status) values ('${show(1)}', '${uid(1)}', 'going'), ('${show(4)}', '${uid(1)}', 'maybe');
    insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values ('${show(1)}', 'Never Seeded', 'ticket', 100);
  `)

  const tables = ['shows', 'show_lineup', 'artists', 'rsvps', 'legacy_identities', 'show_costs', 'profiles']
  const contents = async () => JSON.stringify(await Promise.all(tables.map((table) => q(`select * from public.${table} order by 1, 2`))))
  const before = await contents()
  const rows = await report()
  ok('identity report changes no row', await contents() === before)

  const found = (finding, confidence, subject) => rows.filter((row) => row.finding === finding && (!confidence || row.confidence === confidence) && (subject === undefined || row.subject === subject))
  const one = (finding, confidence, subject) => found(finding, confidence, subject)[0]

  ok('unresolved name keys match the application for case, whitespace, composition and non-Latin names',
    NAMES.every((name) => found('unresolved_artist', 'info', normalizedArtistName(name)).length === 1),
    JSON.stringify(found('unresolved_artist').map((row) => row.subject)))
  const larks = one('artist_spelling_variants', 'info', 'the larks')
  ok('spelling variants keep every original billed name', JSON.stringify([...larks.original_names].sort()) === '["THE LARKS","The   Larks","The Larks"]')
  ok('composed and decomposed spellings are reported as one name', one('artist_spelling_variants', 'info', 'Åsa berg')?.original_names.length === 2)
  ok('a stored Spotify ID makes an unresolved match confirmed, whatever the billed name',
    one('unresolved_matches_identity', 'confirmed', 'billed otherwise')?.refs[0].includes(artist(4)))
  ok('one identity with the same name is a candidate only', one('unresolved_matches_identity', 'candidate', 'aurora vale') &&
    !found('unresolved_matches_identity', 'confirmed', 'aurora vale').length)
  ok('two identities with the same name make the match ambiguous', one('unresolved_matches_identity', 'ambiguous', 'echo')?.refs.filter((ref) => ref.includes('[artist ')).length === 2)
  ok('a punctuation-only resemblance is ambiguous', one('unresolved_resembles_identity', 'ambiguous', 'd.j. nova')?.refs.some((ref) => ref.includes(artist(4))))
  ok('duplicate identities: shared names are ambiguous, a Spotify link to another identity is confirmed',
    one('duplicate_identity', 'ambiguous', 'echo')?.occurrences == 2 && one('duplicate_identity', 'ambiguous', 'glasspilot') &&
    one('duplicate_identity', 'confirmed', 'glass pilot')?.refs.length === 2)
  ok('conflicting Spotify associations are reported (linked entry, and one name with two IDs)',
    one('spotify_conflict', 'confirmed', 'Glass Pilot') && one('spotify_conflict', 'ambiguous', 'pair') === undefined && // show 3's lineup is empty, so only one ID is stored for this name
   
    one('spotify_id_without_identity', 'candidate', 'local act'))
  ok('a show whose lineup was never populated is reported as differing from its billing',
    found('lineup_differs_from_billing', 'confirmed').length === 1 && one('lineup_differs_from_billing').refs[0] === `show ${show(3)}` && one('lineup_differs_from_billing').occurrences == 2)
  ok('similar historical member names are ambiguous and report shared shows, never merged',
    one('member_name_variants', 'ambiguous', 'sam')?.original_names.length === 2 && one('member_name_variants', 'ambiguous', 'sam').refs[0].endsWith(': 1'))
  ok('an unclaimed name that matches a display name is ambiguous', one('unclaimed_name_matches_account', 'ambiguous', 'rowan')?.refs[0] === `account ${uid(2)}`)
  ok('claim leftovers are confirmed: counted twice where the account and the leftover are both Going, otherwise not attached',
    one('claimed_member_counted_twice', 'confirmed', 'Old Alex')?.occurrences == 1 && one('claimed_records_not_attached', 'confirmed', 'Old Alex')?.occurrences == 1)
  ok('a claimed name Going while the account is not is ambiguous, and is neither counted twice nor reattached',
    one('claimed_status_conflict', 'ambiguous', 'Old Alex')?.occurrences == 1 && one('claimed_status_conflict').refs[0].includes(show(4)))
  ok('a name missing from the legacy register is reported', one('legacy_name_not_registered', 'confirmed', 'Never Seeded'))
  ok('summary rows carry totals and finding counts without names or references',
    rows.filter((row) => row.finding === 'summary').every((row) => !row.original_names && !row.refs) &&
    Number(one('summary', 'info', 'shows').occurrences) === 5 && found('summary').some((row) => row.subject === 'findings: duplicate_identity'))

  // Two different Spotify IDs stored for one unresolved name, both on populated lineups.
  await addShow(6, [['Pair', null, spotify('Y')]])
  const again = await report()
  ok('one unresolved name carrying two Spotify IDs is ambiguous', again.some((row) => row.finding === 'spotify_conflict' && row.confidence === 'ambiguous' && row.subject === 'pair'))
}
