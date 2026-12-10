// WP-10 correction: command-line safety, manifest strictness, target isolation and sanitized output. Synthetic data only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { writeSyntheticSnapshot, defaultRows, IDS, SP } from '../helpers/fixtures/v1-snapshot.mjs'
import { parseCliArgs, assertPrivateOutLocation, UsageError } from '../../scripts/lib/v1-import/cli.mjs'
import { assertLocalDockerEngine, assertContainerIdentity, TargetRefused, parseTarget } from '../../scripts/lib/v1-import/executors.mjs'
import { buildPlan, StopRun } from '../../scripts/lib/v1-import/index.mjs'
import { loadSnapshot } from '../../scripts/lib/v1-import/snapshot.mjs'

const work = mkdtempSync(join(tmpdir(), 'v1-cli-test-'))
let n = 0
const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const snap = (o) => writeSyntheticSnapshot(join(work, `s${n++}`), o)
const writeJson = (name, v) => { const p = join(work, `${n++}-${name}`); writeFileSync(p, JSON.stringify(v)); return p }
const stops = (fn) => { try { fn(); return null } catch (e) { assert.ok(e instanceof StopRun, e.stack); return e } }
const refused = (argv, re) => assert.throws(() => parseCliArgs(argv), (e) => e instanceof UsageError && re.test(e.message), argv.join(' '))
const DB = ['--snapshot', 's', '--target', 'docker:supabase_db_st-p9-import', '--expect-target-id', 'x']

test('command line: a flag takes no value, so a false-looking value cannot authorize a commit or enable fixtures', () => {
  refused(['load', ...DB, '--commit', 'false'], /Unexpected argument/)
  refused(['load', ...DB, '--commit=false'], /flag and takes no value/)
  refused(['load', ...DB, '--commit=true'], /flag and takes no value/)
  refused(['plan', '--snapshot', 's', '--allow-fixture', 'false'], /Unexpected argument/)
  refused(['plan', '--snapshot', 's', '--allow-fixture=false'], /flag and takes no value/)
  refused(['load', ...DB], /add --commit/)
  assert.deepEqual(parseCliArgs(['load', ...DB, '--commit']).opts.commit, true)
})

test('command line: unknown, repeated, misplaced and incomplete arguments fail clearly', () => {
  refused(['load', ...DB, '--commit', '--commit'], /given twice/)
  refused(['dry-run', ...DB, '--commit'], /not an option of "dry-run"/)
  refused(['verify', ...DB, '--commit'], /not an option of "verify"/)
  refused(['plan', '--snapshot', 's', '--target', 'docker:x'], /not an option of "plan"/)
  refused(['plan', '--snapshot'], /needs a value/)
  refused(['plan', '--snapshot', '--allow-fixture'], /needs a value/)
  refused(['plan', '--bogus', '1', '--snapshot', 's'], /not an option/)
  refused(['plan'], /--snapshot/)
  refused(['preflight', '--snapshot', 's'], /--target is required/)
  refused(['dry-run', ...DB, '--as-of', 'not a date'], /--as-of/)
  refused(['launch'], /Commands:/)
  refused([], /Commands:/)
})

test('private output must be outside the repository or under its git-ignored .local folder', () => {
  assert.throws(() => assertPrivateOutLocation(join(repo, 'docs'), repo), UsageError)
  assert.throws(() => assertPrivateOutLocation(repo, repo), UsageError)
  assert.throws(() => assertPrivateOutLocation(join(repo, 'tests', 'x'), repo), UsageError)
  assert.doesNotThrow(() => assertPrivateOutLocation(join(repo, '.local', 'phase', 'x'), repo))
  assert.doesNotThrow(() => assertPrivateOutLocation(join(tmpdir(), 'private-x'), repo))
})

test('target isolation: only a local Docker engine and the intended container are accepted', () => {
  const ok = { contextHost: 'npipe:////./pipe/dockerDesktopLinuxEngine', env: {} }
  assert.doesNotThrow(() => assertLocalDockerEngine(ok))
  assert.doesNotThrow(() => assertLocalDockerEngine({ contextHost: 'unix:///var/run/docker.sock', env: {} }))
  for (const env of [{ DOCKER_HOST: 'tcp://203.0.113.5:2375' }, { DOCKER_HOST: 'ssh://user@host' }, { DOCKER_HOST: 'tcp://127.0.0.1:2375' }, { DOCKER_TLS_VERIFY: '1' }, { DOCKER_CERT_PATH: '/certs' }]) {
    assert.throws(() => assertLocalDockerEngine({ ...ok, env }), TargetRefused, JSON.stringify(env))
  }
  assert.throws(() => assertLocalDockerEngine({ contextHost: 'tcp://203.0.113.5:2376', env: {} }), TargetRefused)
  assert.throws(() => assertLocalDockerEngine({ contextHost: null, env: {} }), TargetRefused)
  assert.throws(() => assertLocalDockerEngine({ contextHost: 'tcp://x', env: { DOCKER_CONTEXT: 'remote-prod' } }), TargetRefused)
  const good = { name: 'supabase_db_st-p9-import', running: true, image: 'public.ecr.aws/supabase/postgres:17.6.1.084', project: 'st-p9-import' }
  assert.doesNotThrow(() => assertContainerIdentity(good, 'supabase_db_st-p9-import'))
  assert.throws(() => assertContainerIdentity({ ...good, name: 'other' }, 'supabase_db_st-p9-import'), TargetRefused)
  assert.throws(() => assertContainerIdentity({ ...good, running: false }, 'supabase_db_st-p9-import'), TargetRefused)
  assert.throws(() => assertContainerIdentity({ ...good, image: 'nginx' }, 'supabase_db_st-p9-import'), TargetRefused)
  assert.throws(() => assertContainerIdentity({ ...good, project: 'st-p9-visual' }, 'supabase_db_st-p9-import'), TargetRefused)
  assert.doesNotThrow(() => assertContainerIdentity({ ...good, name: 'p9imp-x', project: '' }, 'p9imp-x'))
  assert.throws(() => parseTarget('postgres://u:p@localhost/postgres'), TargetRefused)
})

// ---- manifests ------------------------------------------------------------------------------------------------------------
const stamp = { approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z' }
const artistDecision = (over) => ({ id: 'AD-1', kind: 'link_entry', status: 'approved', ...stamp, show_id: IDS.show(2), slot: 2, billed_name: 'Tracked One', spotify_id: SP.trackedOne, ...over })
const artistManifest = (decisions, extra = {}) => ({ format: 'show-tracker-v1-import/artist-decisions', version: 1, decisions, ...extra })

test('approved decisions need the matching snapshot fingerprint; absent is not the same as matching', () => {
  const dir = snap()
  const fp = loadSnapshot(dir).snapshotFingerprint
  const run = (manifest, options = {}) => buildPlan({ snapshotDir: dir, artistDecisions: writeJson('m.json', manifest), ...options })
  assert.match(JSON.stringify(stops(() => run(artistManifest([artistDecision()]))).problems), /needs the snapshot_fingerprint/)
  assert.match(JSON.stringify(stops(() => run(artistManifest([artistDecision()], { snapshot_fingerprint: 'f'.repeat(64) }))).problems), /snapshot_fingerprint differs/)
  assert.doesNotThrow(() => run(artistManifest([artistDecision()], { snapshot_fingerprint: fp })))
  // A hypothetical fixture may omit it, but only with the explicit test flag; a proposed-only manifest applies nothing.
  assert.doesNotThrow(() => run(artistManifest([artistDecision()], { fixture: true }), { allowFixture: true }))
  assert.match(JSON.stringify(stops(() => run(artistManifest([artistDecision()], { fixture: true }))).problems), /fixture manifest/)
  const proposed = run(artistManifest([artistDecision({ status: 'proposed' })]))
  assert.equal(proposed.manifestStatus.artistDecisions.proposed, 1)
  assert.equal(proposed.plan.target.show_lineup.find((l) => l.show_id === IDS.show(2) && l.slot === 2).artist_id, null)
  // A source change invalidates the decision even with a fingerprint of the old snapshot.
  const changed = snap({ rows: (() => { const r = defaultRows(); r.shows[1].show_artists[2].artist = 'Someone New'; return r })() })
  assert.ok(stops(() => buildPlan({ snapshotDir: changed, artistDecisions: writeJson('m2.json', artistManifest([artistDecision()], { snapshot_fingerprint: fp })) })))
})

test('a decision can never replace an exact Spotify identity; acknowledgements must name a really repeated name', () => {
  const dir = snap()
  const fp = loadSnapshot(dir).snapshotFingerprint
  const m = (decisions) => artistManifest(decisions, { snapshot_fingerprint: fp })
  const run = (decisions) => buildPlan({ snapshotDir: dir, artistDecisions: writeJson('d.json', m(decisions)) })
  // show 2 slot 0 is "Untracked Act Renamed" and already carries an exact Spotify id; show 2 slot 1 likewise.
  for (const over of [{ slot: 0, billed_name: 'Untracked Act Renamed', spotify_id: SP.trackedTwo }, { slot: 1, billed_name: 'Tracked Two', spotify_id: SP.trackedOne }]) {
    assert.match(JSON.stringify(stops(() => run([artistDecision(over)])).problems), /already has an exact Spotify identity/)
  }
  assert.match(JSON.stringify(stops(() => run([artistDecision({ slot: 1, billed_name: 'Tracked Two', kind: 'keep_unresolved', spotify_id: undefined })])).problems), /already has an exact Spotify identity/)
  assert.match(JSON.stringify(stops(() => run([artistDecision({ spotify_id: 'ZZZZZZZZZZZZZZZZZZZZZZ' })])).problems), /no artist or lineup entry in the snapshot carries/)
  // Show 3 repeats "Repeated" twice; show 1 does not repeat anything.
  const ack = (over) => ({ id: 'AK-1', kind: 'acknowledge_repeated_name', status: 'approved', ...stamp, show_id: IDS.show(3), billed_name: 'Repeated', ...over })
  const ok = run([ack()])
  assert.equal(ok.plan.report.reviewItems.find((i) => i.rule === 'repeated_billed_name_pending_owner_review').count, 0)
  assert.match(JSON.stringify(stops(() => run([ack({ billed_name: 'Not Repeated' })])).problems), /does not repeat that billed name/)
  assert.match(JSON.stringify(stops(() => run([ack({ show_id: IDS.show(1), billed_name: 'Tracked One' })])).problems), /does not repeat that billed name/)
  assert.match(JSON.stringify(stops(() => run([ack(), ack({ id: 'AK-2' })])).problems), /already acknowledged/)
  // An acknowledgement of a different name in the same show does not hide the repeated one.
  const other = buildPlan({ snapshotDir: dir, artistDecisions: writeJson('o.json', m([ack({ billed_name: 'Repeated' })])) })
  assert.equal(other.plan.report.reviewItems.find((i) => i.rule === 'repeated_billed_name_pending_owner_review').count, 0)
})

test('venue decisions: conflicting, chained, cyclic, repeated and unknown groups are refused', () => {
  const dir = snap()
  const fp = loadSnapshot(dir).snapshotFingerprint
  const key = (v, c) => `${v}\n${c}`
  const A = key('the hall', 'testville'), B = key('the hall', 'otherburg')
  const merge = (id, over) => ({ id, kind: 'merge_groups', status: 'approved', ...stamp, merge: [B], into: A, ...over })
  const run = (decisions) => buildPlan({ snapshotDir: dir, venueDecisions: writeJson('v.json', { format: 'show-tracker-v1-import/venue-decisions', version: 1, snapshot_fingerprint: fp, decisions }) })
  assert.equal(run([merge('V1')]).plan.target.venues.length, 1)
  assert.match(JSON.stringify(stops(() => run([merge('V1'), merge('V2', { into: key('x', 'y') })])).problems), /conflicting mappings|does not exist/)
  assert.match(JSON.stringify(stops(() => run([merge('V1'), merge('V2', { merge: [A], into: B })])).problems), /chain or cycle/)
  assert.match(JSON.stringify(stops(() => run([merge('V1', { merge: [B, B] })])).problems), /listed twice/)
  assert.match(JSON.stringify(stops(() => run([merge('V1', { merge: [key('nope', 'nowhere')] })])).problems), /does not exist in the snapshot/)
  assert.match(JSON.stringify(stops(() => run([merge('V1', { into: key('nope', 'nowhere') })])).problems), /does not exist in the snapshot/)
  assert.match(JSON.stringify(stops(() => run([merge('V1'), { id: 'V2', kind: 'keep_separate', status: 'approved', ...stamp, groups: [B] }])).problems), /kept separate and merged/)
  assert.match(JSON.stringify(stops(() => run([merge('V1', { into: B })])).problems), /into itself/)
})

test('member mappings carry no address, account or other pointer to a person', () => {
  const dir = snap()
  const fp = loadSnapshot(dir).snapshotFingerprint
  const mm = (over) => ({ id: 'M1', kind: 'approve_mapping', status: 'approved', ...stamp, legacy_name: 'Sam', invitation_email_ref: 'invitation-ref-1', ...over })
  const run = (decisions) => buildPlan({ snapshotDir: dir, memberMappings: writeJson('mm.json', { format: 'show-tracker-v1-import/member-mappings', version: 1, snapshot_fingerprint: fp, decisions }) })
  assert.equal(run([mm()]).manifestStatus.memberMappings.approved, 1)
  for (const [over, re] of [[{ email: 'x@example.test' }, /not allowed/], [{ user_id: '00000000-0000-4000-8000-000000000001' }, /not allowed/], [{ account: 'a' }, /not allowed/], [{ note: 'ask sam@example.test' }, /looks like an email/], [{ invitation_email_ref: 'sam@example.test' }, /looks like an email/], [{ legacy_name: 'Dana' }, /not an ownership identifier/], [{ kind: 'no_mapping' }, /carries no invitation reference/], [{ invitation_email_ref: undefined }, /needs invitation_email_ref/]]) {
    assert.match(JSON.stringify(stops(() => run([mm(over)])).problems), re, JSON.stringify(over))
  }
  assert.match(JSON.stringify(stops(() => run([mm(), mm({ id: 'M2' })])).problems), /already decided/)
})

// ---- output --------------------------------------------------------------------------------------------------------------
const CLI = join(repo, 'scripts', 'v1-import.mjs')
const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })

test('the command line prints no source name, decision id, path or SQL detail when validation fails', () => {
  const dir = snap()
  const secretId = 'Alex-owner-decision-SECRET'
  const bad = writeJson('bad.json', artistManifest([artistDecision({ id: secretId, billed_name: 'Totally Different' })], { fixture: true }))
  const r = cli(['plan', '--snapshot', dir, '--artist-decisions', bad, '--allow-fixture'])
  assert.equal(r.status, 2)
  const text = r.stdout + r.stderr
  for (const s of [secretId, 'Totally Different', 'Tracked One', 'Alex', dir, 'example.test']) assert.equal(text.includes(s), false, `leaked ${s}`)
  assert.match(text, /billed_name differs/)
})

test('the command line: exit codes and refusals', () => {
  const dir = snap()
  assert.equal(cli(['load', '--snapshot', dir, '--target', 'docker:supabase_db_st-p9-import', '--expect-target-id', 'x']).status, 1)
  assert.match(cli(['load', '--snapshot', dir, '--target', 'docker:supabase_db_st-p9-import', '--commit', 'false']).stderr, /USAGE/)
  const hosted = cli(['dry-run', '--snapshot', dir, '--target', 'postgres://postgres:secretpassword@db.abcdefgh.supabase.co:5432/postgres'])
  assert.equal(hosted.status, 3)
  assert.equal((hosted.stdout + hosted.stderr).includes('secretpassword'), false, 'the refusal must not echo the connection string')
  const plan = cli(['plan', '--snapshot', dir])
  assert.equal(plan.status, 0)
  const missing = cli(['plan', '--snapshot', join(work, 'does-not-exist-private-name')])
  assert.notEqual(missing.status, 0)
  assert.equal((missing.stdout + missing.stderr).includes('does-not-exist-private-name'), false)
  const priv = cli(['plan', '--snapshot', dir, '--private-out', join(repo, 'docs')])
  assert.equal(priv.status, 1)
  assert.match(priv.stderr, /outside the repository/)
})

test.after(() => rmSync(work, { recursive: true, force: true }))
