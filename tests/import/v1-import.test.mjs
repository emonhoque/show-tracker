// WP-10: the V1 historical import pipeline, on a SYNTHETIC snapshot and a PGlite copy of the V2 schema.
// Nothing here reads real data. Verification against the private snapshot is run outside Git (operator guide).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeSyntheticSnapshot, defaultRows, IDS, SP } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { decodeCopyField, parseCopyBlocks, parsePgTextArray } from '../../scripts/lib/v1-import/copy-parser.mjs'
import { derivedId, uuidV5, isUuid } from '../../scripts/lib/v1-import/ids.mjs'
import { loadSnapshot, verifySnapshotManifest } from '../../scripts/lib/v1-import/snapshot.mjs'
import { buildPlan, runLoad, StopRun, sanitizedEvidence } from '../../scripts/lib/v1-import/index.mjs'
import { parseTarget, pgliteExecutor, TargetRefused } from '../../scripts/lib/v1-import/executors.mjs'
import { preflightTarget } from '../../scripts/lib/v1-import/target.mjs'
import { verifyImport } from '../../scripts/lib/v1-import/verify.mjs'
import { buildLoadScript } from '../../scripts/lib/v1-import/load-script.mjs'

const work = mkdtempSync(join(tmpdir(), 'v1-import-test-'))
let counter = 0
const snapshot = (options) => writeSyntheticSnapshot(join(work, `snap-${counter++}`), options)
const writeJson = (name, value) => { const p = join(work, `${counter++}-${name}`); writeFileSync(p, JSON.stringify(value)); return p }
const stops = (fn) => { try { fn(); return null } catch (e) { assert.ok(e instanceof StopRun, e.stack); return e } }

// ---------------------------------------------------------------------------------------------------------------------
test('COPY text decoding: escapes, NULL and arrays', () => {
  assert.equal(decodeCopyField('\\N'), null)
  assert.equal(decodeCopyField('a\\tb\\nc\\\\d'), 'a\tb\nc\\d')
  assert.equal(decodeCopyField('\\x41\\101'), 'AA')
  assert.deepEqual(parsePgTextArray('{a,"b c",NULL,"q\\"x"}'), ['a', 'b c', null, 'q"x'])
  assert.deepEqual(parsePgTextArray('{}'), [])
  assert.throws(() => parseCopyBlocks('COPY "public"."t" ("a", "b") FROM stdin;\n1\n\\.\n'), /1 fields, expected 2/)
  assert.throws(() => parseCopyBlocks('COPY "public"."t" ("a") FROM stdin;\n1\n'), /not terminated/)
})

test('derived identifiers are deterministic, namespaced and valid UUIDs', () => {
  assert.equal(derivedId('venue', 'a'), derivedId('venue', 'a'))
  assert.notEqual(derivedId('venue', 'a'), derivedId('artist', 'a'))
  assert.notEqual(derivedId('show_lineup', 'x', '1'), derivedId('show_lineup', 'x', '11'))
  assert.ok(isUuid(derivedId('rsvp', 'a', 'b')))
  // The published version-5 test vector (DNS namespace, "www.example.com").
  assert.equal(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '2ed6657d-e927-568b-95e1-2665a8aea6a2')
})

test('snapshot intake: manifest verified, counts exact, and tampering is detected', () => {
  const dir = snapshot()
  assert.equal(verifySnapshotManifest(dir).ok, true)
  const s = loadSnapshot(dir)
  assert.equal(s.issues.length, 0)
  assert.equal(s.inventory.shows.rows, 4)
  assert.equal(s.inventory.user_badges.rows, 2)
  assert.equal(s.inventory.user_artists.rows, 0)
  assert.match(s.inventory.shows.digest, /^[0-9a-f]{64}$/)
  assert.deepEqual(verifySnapshotManifest(dir).unlisted, [], 'reading the snapshot adds nothing to it')
  writeFileSync(join(dir, 'full-backup', 'data.sql'), readFileSync(join(dir, 'full-backup', 'data.sql'), 'utf8') + '-- tampered\n')
  assert.equal(verifySnapshotManifest(dir).ok, false)
  assert.ok(stops(() => buildPlan({ snapshotDir: dir })).problems.some((p) => p.rule === 'manifest_mismatch'))
})

test('source schema compatibility: an unmapped table or column, a missing column, an unknown enum value and a bad uuid all stop the run', () => {
  const rule = (options, name) => assert.ok(stops(() => buildPlan({ snapshotDir: snapshot(options) })).problems.some((p) => p.rule === name), name)
  rule({ extraTable: true }, 'source_table_unmapped')
  rule({ extraColumn: ['shows', 'surprise'] }, 'source_column_unmapped')
  rule({ dropColumn: ['rsvps', 'status'] }, 'source_column_missing')
  rule({ authUser: true }, 'source_table_expected_empty_is_not')
  const enumBad = defaultRows(); enumBad.show_costs[0].category = 'teleportation'
  rule({ rows: enumBad }, 'source_value_invalid')
  const uuidBad = defaultRows(); uuidBad.shows[0].id = 'not-a-uuid'
  rule({ rows: uuidBad }, 'source_value_invalid')
})

test('the transformation is deterministic: the same snapshot gives the same plan digest, rows and load script', () => {
  const a = buildPlan({ snapshotDir: snapshot() }), b = buildPlan({ snapshotDir: snapshot() })
  assert.equal(a.plan.digest, b.plan.digest)
  assert.deepEqual(a.plan.target, b.plan.target)
  assert.equal(a.snapshot.snapshotFingerprint, b.snapshot.snapshotFingerprint)
  assert.equal(buildLoadScript(a.plan, { label: 'x', mode: 'rollback' }).digest, buildLoadScript(b.plan, { label: 'x', mode: 'rollback' }).digest)
})

test('venues follow MIG-030: case and spacing group, a different city does not, a placeholder gets none', () => {
  const { plan } = buildPlan({ snapshotDir: snapshot() })
  const { venues, shows } = plan.target
  assert.equal(venues.length, 2)
  const byShow = Object.fromEntries(shows.map((s) => [s.id, s.venue_id]))
  assert.equal(byShow[IDS.show(1)], byShow[IDS.show(2)])
  assert.notEqual(byShow[IDS.show(1)], byShow[IDS.show(3)])
  assert.equal(byShow[IDS.show(4)], null)
  const home = venues.find((v) => v.id === byShow[IDS.show(1)])
  assert.equal(home.name, 'the hall') // named after the most recent show of the group, whitespace collapsed
  assert.equal(home.city, 'testville')
  assert.equal(shows.find((s) => s.id === IDS.show(1)).venue, 'The  Hall', 'the original venue text is kept')
})

test('lineups follow MIG-029: exact Spotify ids link, untracked ids get inactive identities, names never match', () => {
  const { plan } = buildPlan({ snapshotDir: snapshot() })
  const { artists, show_lineup: lineup } = plan.target
  assert.equal(artists.length, 3)
  const created = artists.find((a) => a.spotify_id === SP.untracked)
  assert.equal(created.is_active, false)
  assert.equal(created.artist_name, 'Untracked Act Renamed') // the most recent billing names it
  assert.equal(created.spotify_url, `https://open.spotify.com/artist/${SP.untracked}`)
  assert.equal(created.created_by, null)
  assert.equal(artists.find((a) => a.id === IDS.artist1).is_active, true) // tracked status is preserved
  assert.equal(artists.find((a) => a.id === IDS.artist2).is_active, false)
  const entry = (show, slot) => lineup.find((l) => l.show_id === show && l.slot === slot)
  assert.equal(entry(IDS.show(1), 0).artist_id, IDS.artist1)
  assert.equal(entry(IDS.show(1), 1).artist_id, created.id)
  assert.equal(entry(IDS.show(1), 2).artist_id, null) // no Spotify id: unresolved
  assert.equal(entry(IDS.show(2), 2).artist_id, null) // same name as a tracked artist but no id: not linked (B-91)
  assert.equal(entry(IDS.show(3), 4).artist_id, null) // a malformed Spotify id is not trusted
  assert.equal(entry(IDS.show(3), 4).billing, null) // a position outside Headliner/Support/Local is stored as none
  assert.deepEqual(lineup.filter((l) => l.show_id === IDS.show(3)).map((l) => l.slot), [0, 1, 4]) // slots follow the array index
  const json = plan.target.shows.find((s) => s.id === IDS.show(1)).show_artists
  assert.equal(json[0].artist_id, IDS.artist1)
  assert.equal(json[2].artist_id, undefined)
  assert.equal(plan.report.summary.lineup.unresolvedMalformedSpotifyId, 1)
})

test('review items are counted for the owner and never decided by the importer', () => {
  const { plan } = buildPlan({ snapshotDir: snapshot() })
  const count = (r) => plan.report.reviewItems.find((i) => i.rule === r).count
  assert.equal(count('b91_candidates_pending_owner_review'), 1)
  assert.equal(count('repeated_billed_name_pending_owner_review'), 1)
  assert.equal(plan.report.privateDetail.repeatedNameShows[0].showId, IDS.show(3))
  // The fixture's Discord id ends in zeros: it is counted for the owner and carried exactly, never reconstructed.
  assert.equal(count('discord_ids_suspected_rounded_carried_as_is'), 1)
  assert.equal(plan.target.discord_user_mapping[0].discord_user_id, '123456789012345000')
})

test('ownership stays text: no account is created or guessed, and V1 awards are not imported', () => {
  const { plan } = buildPlan({ snapshotDir: snapshot() })
  const t = plan.target
  assert.ok(t.rsvps.every((r) => r.user_id === null && typeof r.name === 'string'))
  assert.ok(t.show_costs.every((r) => r.user_id === null && r.legacy_user_name === 'Alex'))
  assert.ok(t.merch_items.every((r) => r.user_id === null && r.legacy_user_name === 'Alex'))
  assert.equal(t.rsvps.filter((r) => r.name.toLowerCase() === 'alex').length, 3, 'case variants stay separate rows')
  assert.equal('user_badges' in t, false)
  assert.equal(plan.report.summary.excluded.user_badges, 2)
  assert.equal(t.secret_badge_definitions.length, 1)
})

// ---- manifests ---------------------------------------------------------------------------------------------------------
const decision = (over) => ({ id: 'AD-1', kind: 'link_entry', status: 'approved', approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z', show_id: IDS.show(2), slot: 2, billed_name: 'Tracked One', spotify_id: SP.trackedOne, ...over })
const artistManifest = (decisions, extra = {}) => ({ format: 'show-tracker-v1-import/artist-decisions', version: 1, fixture: true, decisions, ...extra })

test('an approved artist decision links exactly the named entry; a proposed one changes nothing', () => {
  const dir = snapshot()
  const approved = buildPlan({ snapshotDir: dir, artistDecisions: writeJson('a.json', artistManifest([decision()])), allowFixture: true })
  assert.equal(approved.plan.target.show_lineup.find((l) => l.show_id === IDS.show(2) && l.slot === 2).artist_id, IDS.artist1)
  assert.equal(approved.plan.report.reviewItems.find((i) => i.rule === 'b91_candidates_pending_owner_review').count, 0)
  assert.equal(approved.plan.target.shows.find((s) => s.id === IDS.show(2)).show_artists[2].artist_id, IDS.artist1)
  const proposed = buildPlan({ snapshotDir: dir, artistDecisions: writeJson('p.json', artistManifest([decision({ status: 'proposed', approved_by: undefined, approved_at: undefined })])), allowFixture: true })
  assert.equal(proposed.plan.target.show_lineup.find((l) => l.show_id === IDS.show(2) && l.slot === 2).artist_id, null)
  assert.equal(proposed.manifestStatus.artistDecisions.proposed, 1)
})

test('manifest validation: fixtures, approval, stale billed names, unknown shows and snapshot mismatch are refused', () => {
  const dir = snapshot()
  const refuse = (manifest, re, options = { allowFixture: true }) => {
    const e = stops(() => buildPlan({ snapshotDir: dir, artistDecisions: writeJson('m.json', manifest), ...options }))
    assert.ok(e, 'expected a stop')
    assert.match(JSON.stringify(e.problems), re)
  }
  refuse(artistManifest([decision()]), /fixture manifest/, {})
  refuse(artistManifest([decision({ approved_by: undefined })]), /approved decision names approved_by/)
  refuse(artistManifest([decision({ billed_name: 'Someone Else' })]), /billed_name differs/)
  refuse(artistManifest([decision({ show_id: IDS.show(9) })]), /not a source show/)
  refuse(artistManifest([decision({ slot: 40 })]), /no lineup entry/)
  refuse(artistManifest([decision(), decision({ id: 'AD-2' })]), /two decisions for one entry/)
  refuse(artistManifest([decision({ spotify_id: 'short' })]), /22-character/)
  refuse(artistManifest([decision()], { snapshot_fingerprint: 'f'.repeat(64) }), /snapshot_fingerprint differs/)
  refuse({ format: 'wrong', version: 1, decisions: [] }, /format must be/)
})

test('a manual identity is created only when an approved decision says so, and is never matched by name afterwards', () => {
  const m = artistManifest([decision({ id: 'AD-9', kind: 'create_manual_identity', artist_name: 'Tracked One (local)', spotify_id: undefined })])
  const { plan } = buildPlan({ snapshotDir: snapshot(), artistDecisions: writeJson('mi.json', m), allowFixture: true })
  const manual = plan.target.artists.find((a) => a.artist_name === 'Tracked One (local)')
  assert.equal(manual.spotify_id, null)
  assert.equal(manual.is_active, false)
  assert.equal(manual.id, derivedId('artist', 'manual', 'AD-9'))
  assert.equal(plan.target.artists.filter((a) => a.artist_name === 'Tracked One').length, 1)
})

test('venue merges happen only through an approved decision', () => {
  const key = (v, c) => `${v}\n${c}`
  const m = { format: 'show-tracker-v1-import/venue-decisions', version: 1, fixture: true, decisions: [{ id: 'VD-1', kind: 'merge_groups', status: 'approved', approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z', merge: [key('the hall', 'otherburg')], into: key('the hall', 'testville') }] }
  const { plan } = buildPlan({ snapshotDir: snapshot(), venueDecisions: writeJson('v.json', m), allowFixture: true })
  assert.equal(plan.target.venues.length, 1)
  assert.equal(new Set(plan.target.shows.map((s) => s.venue_id).filter(Boolean)).size, 1)
  const bad = { ...m, decisions: [{ ...m.decisions[0], merge: [key('nope', 'nowhere')] }] }
  assert.ok(stops(() => buildPlan({ snapshotDir: snapshot(), venueDecisions: writeJson('v2.json', bad), allowFixture: true })))
})

test('member mappings are validated against the source and carry no email address', () => {
  const dir = snapshot()
  const ok = { format: 'show-tracker-v1-import/member-mappings', version: 1, fixture: true, decisions: [{ id: 'M1', kind: 'approve_mapping', status: 'approved', approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z', legacy_name: 'Sam', invitation_email_ref: 'invitation-ref-1' }] }
  const built = buildPlan({ snapshotDir: dir, memberMappings: writeJson('mm.json', ok), allowFixture: true })
  assert.equal(built.manifestStatus.memberMappings.approved, 1)
  assert.ok(built.manifestStatus.memberMappings.unresolvedIdentities >= 3)
  for (const bad of [{ ...ok.decisions[0], legacy_name: 'Nobody' }, { ...ok.decisions[0], email: 'x@example.test' }]) {
    assert.ok(stops(() => buildPlan({ snapshotDir: dir, memberMappings: writeJson('mm2.json', { ...ok, decisions: [bad] }), allowFixture: true })))
  }
})

// ---- targets -----------------------------------------------------------------------------------------------------------
test('only isolated local targets are accepted: connection strings, hosted addresses and unlisted containers are refused', () => {
  for (const spec of ['postgres://u:p@db.example.test/postgres', 'postgresql://x', 'https://abc.supabase.co', 'db.abc.supabase.co', 'docker:supabase_db_tracker', 'docker:supabase_db_show-tracker-v2', 'docker:', '', undefined, 'sqlite:x']) {
    assert.throws(() => parseTarget(spec), TargetRefused, String(spec))
  }
  assert.deepEqual(parseTarget('docker:supabase_db_st-p9-import'), { kind: 'docker', value: 'supabase_db_st-p9-import' })
  assert.deepEqual(parseTarget('docker:p9imp-rehearsal-1'), { kind: 'docker', value: 'p9imp-rehearsal-1' })
  assert.equal(parseTarget('pglite:memory').kind, 'pglite')
})

// ---- the database ---------------------------------------------------------------------------------------------------------
const rowsOf = async (db, sql) => (await db.query(sql)).rows
const countOf = async (db, table) => (await rowsOf(db, `select count(*)::int c from ${table}`))[0].c
const IMPORTED = ['shows', 'venues', 'artists', 'show_lineup', 'rsvps', 'show_costs', 'merch_items', 'releases', 'discord_user_mapping', 'discord_artist_follows', 'presale_reminders', 'legacy_identities', 'user_badges']

test('against the real schema: preflight, no-write dry run, commit, verification, rerun refusal', async () => {
  const db = await buildV2Target()
  const ex = await pgliteExecutor(db)
  const built = buildPlan({ snapshotDir: snapshot() })

  const pre = await preflightTarget(ex, { sourceEnums: built.snapshot.schema.enums })
  assert.deepEqual(pre.errors, [])
  assert.equal(pre.info.mig055Present, true, 'the MIG-055 candidate is part of the chain under test')
  assert.ok(pre.warnings.some((w) => w.rule === 'server_major_not_17_test_engine'))

  // Dry run: everything is loaded and verified inside one transaction that is rolled back.
  const dry = await runLoad(built, ex, { mode: 'rollback' })
  assert.equal(dry.evidence.mode, 'rollback')
  assert.equal(dry.evidence.counts.shows, 4)
  for (const t of IMPORTED) assert.equal(await countOf(db, t), 0, `dry run left rows in ${t}`)
  assert.equal(await countOf(db, 'private.audit_events'), 0, 'the dry run left no audit event')

  // Commit.
  const real = await runLoad(built, ex, { mode: 'commit' })
  assert.deepEqual(real.verification.checks.filter((c) => !c.pass), [])
  assert.equal(real.evidence.audit_import_events, 1)
  assert.equal(await countOf(db, 'shows'), 4)
  assert.equal(await countOf(db, 'show_lineup'), 9)
  assert.equal(await countOf(db, 'artists'), 3)
  assert.equal(await countOf(db, 'user_badges'), 0, 'V1 awards are not imported')
  assert.equal(await countOf(db, 'private.badge_archive'), 0)
  assert.equal(buildLoadScript(built.plan, { label: 'l', mode: 'commit' }).digest, buildLoadScript(built.plan, { label: 'l', mode: 'commit' }).digest)

  // Rerun refusal: a second load is refused before it writes anything.
  const again = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e)
  assert.ok(again instanceof StopRun && again.stage === 'preflight')
  assert.ok(again.problems.some((p) => p.rule === 'target_not_empty'))
  assert.equal(await countOf(db, 'shows'), 4)
  await sleep(500); await db.close()
})

test('an injected failure part-way through rolls everything back, and a clean retry then succeeds', async () => {
  const db = await buildV2Target()
  const ex = await pgliteExecutor(db)
  const built = buildPlan({ snapshotDir: snapshot() })
  for (const table of ['venues', 'show_lineup', 'presale_reminders']) {
    await assert.rejects(runLoad(built, ex, { mode: 'commit', failAfterTable: table }), /injected failure/)
    for (const t of IMPORTED) assert.equal(await countOf(db, t), 0, `${t} kept rows after a failure after ${table}`)
    assert.equal(await countOf(db, 'private.audit_events'), 0)
  }
  assert.deepEqual(await rowsOf(db, "select tgname from pg_trigger where tgname = 'trigger_auto_follow_artist' and tgenabled <> 'O'"), [], 'a failed load never leaves a trigger disabled')
  const ok = await runLoad(built, ex, { mode: 'commit' })
  assert.equal(ok.verification.ok, true)
  await sleep(500); await db.close()
})

test('trigger side effects are contained: no placeholder follows, no RSVP written by the Discord table, original follows kept', async () => {
  const db = await buildV2Target()
  const ex = await pgliteExecutor(db)
  await runLoad(buildPlan({ snapshotDir: snapshot() }), ex, { mode: 'commit' })
  const follows = await rowsOf(db, 'select guild_id, channel_id, artist_id, is_paused from discord_artist_follows')
  assert.equal(follows.length, 1)
  assert.equal(follows[0].guild_id, '900000000000000001')
  assert.equal(await countOf(db, 'rsvps'), 6)
  assert.equal(await countOf(db, 'discord_rsvps'), 1)
  assert.deepEqual(await rowsOf(db, "select tgname from pg_trigger where tgrelid in ('public.artists'::regclass, 'public.discord_rsvps'::regclass) and not tgisinternal and tgenabled <> 'O'"), [], 'every trigger is enabled again after the load')
  // The rounded Discord id is carried as the text it is, never converted or "repaired".
  assert.equal((await rowsOf(db, 'select discord_user_id from discord_user_mapping'))[0].discord_user_id, '123456789012345000')
  await sleep(500); await db.close()
})

test('preflight refuses a target it does not understand', async () => {
  const db = await buildV2Target()
  const ex = await pgliteExecutor(db)
  const enums = buildPlan({ snapshotDir: snapshot() }).snapshot.schema.enums
  const errorsOf = async () => (await preflightTarget(ex, { sourceEnums: enums })).errors

  await db.exec('create function public.zz_surprise() returns trigger language plpgsql as $$ begin return new; end $$; create trigger zz_surprise after insert on public.rsvps for each row execute function public.zz_surprise();')
  assert.ok((await errorsOf()).some((e) => e.rule === 'trigger_not_classified' && e.trigger === 'zz_surprise'))
  await db.exec('drop trigger zz_surprise on public.rsvps')

  await db.exec("alter table public.venues add column zz_required text not null default 'x'; alter table public.venues alter column zz_required drop default;")
  assert.ok((await errorsOf()).some((e) => e.rule === 'target_column_not_loaded' && e.column === 'zz_required'))
  await db.exec('alter table public.venues drop column zz_required')

  await db.exec("create or replace function public.sync_discord_rsvp_to_main() returns trigger language plpgsql set search_path = '' as $$ begin return new; end $$;")
  assert.ok((await errorsOf()).some((e) => e.rule === 'rsvp_sync_function_not_retired'))

  await db.exec("insert into public.shows (title, date_time, venue, time_local) values ('Dev row', now(), 'V', '20:00')")
  assert.ok((await errorsOf()).some((e) => e.rule === 'target_not_empty' && e.table === 'shows'))
  await sleep(500); await db.close()
})

test('docker targets require the matching target id; a wrong or missing id stops before any write', async () => {
  const db = await buildV2Target()
  const base = await pgliteExecutor(db)
  const fake = { ...base, kind: 'docker' } // the same database, behaving as a container target
  const enums = buildPlan({ snapshotDir: snapshot() }).snapshot.schema.enums
  assert.ok((await preflightTarget(fake, { sourceEnums: enums })).errors.some((e) => e.rule === 'target_id_not_given'))
  await db.exec("select set_config('show_tracker.import_target', 'other', false)")
  assert.ok((await preflightTarget(fake, { expectTargetId: 'mine', sourceEnums: enums })).errors.some((e) => e.rule === 'target_id_mismatch'))
  await db.exec("select set_config('show_tracker.import_target', 'mine', false)")
  assert.deepEqual((await preflightTarget(fake, { expectTargetId: 'mine', sourceEnums: enums })).errors, [])
  await sleep(500); await db.close()
})

test('verification is not vacuous: damage after the import is detected', async () => {
  const db = await buildV2Target()
  const ex = await pgliteExecutor(db)
  const built = buildPlan({ snapshotDir: snapshot() })
  await runLoad(built, ex, { mode: 'commit' })
  const failing = async () => (await verifyImport(ex, built.plan, built.snapshot, { manifests: built.manifests })).checks.filter((c) => !c.pass).map((c) => c.id)
  assert.deepEqual(await failing(), [])
  await db.exec("update public.releases set name = name || ' (edited)'")
  assert.ok((await failing()).includes('V-02'))
  await db.exec("update public.releases set name = replace(name, ' (edited)', '')")
  assert.deepEqual(await failing(), [])
  await db.exec("insert into public.user_badges (legacy_user_name, badge_key) values ('Alex', 'first_show')")
  assert.ok((await failing()).includes('V-03'))
  await db.exec('delete from public.user_badges')
  await db.exec("update public.show_costs set amount_minor = amount_minor + 1 where category = 'ticket'")
  assert.ok((await failing()).includes('V-02'))
  await db.exec("update public.show_costs set amount_minor = amount_minor - 1 where category = 'ticket'")
  await db.exec(`update public.shows set show_artists = '[]'::jsonb where id = '${IDS.show(1)}'`)
  assert.ok((await failing()).includes('V-06'))
  await sleep(500); await db.close()
})

test('the sanitized evidence names no person, show, venue, artist or address', () => {
  const text = JSON.stringify(sanitizedEvidence(buildPlan({ snapshotDir: snapshot() })))
  for (const secret of ['Alex', 'Sam', 'Dana', 'Tracked One', 'Synthetic Night', 'The Hall', 'example.test', 'dorosdstv5ifoevu', SP.trackedOne, IDS.show(1)]) {
    assert.equal(text.includes(secret), false, `evidence leaked ${secret}`)
  }
})

test.after(() => rmSync(work, { recursive: true, force: true }))

test('the docker query wrapper returns every row as one JSON line, even when a column is called t', async () => {
  const { wrapQuery } = await import('../../scripts/lib/v1-import/executors.mjs')
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite()
  const sql = wrapQuery("select 'a' as t, 1 as v union all select 'b', 2 union all select 'c', 3")
  const line = (await db.exec(sql.split(';\n').slice(1).join(';\n'))).at(-1).rows[0]
  const text = Object.values(line)[0]
  assert.ok(!text.includes('\n'))
  assert.deepEqual(JSON.parse(text), [{ t: 'a', v: 1 }, { t: 'b', v: 2 }, { t: 'c', v: 3 }])
  await db.close()
})
