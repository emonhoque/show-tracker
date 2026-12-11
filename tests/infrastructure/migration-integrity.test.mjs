// Applied migrations are never edited (AGENTS.md section 8, docs/v2/DATABASE.md section 2).
//
// All fifteen files below are applied to hosted V2 and registered in its migration history (the first eight before
// Phase 6; the four dated 20261206 0000 to 0300 were applied and registered during the Phase 6 rollout, owner-confirmed
// 2026-12-06; MIG-031 and MIG-032 during the MAINT-07 rollout, owner-confirmed 2026-12-06; MIG-033 for MAINT-09.3a,
// registration owner-confirmed 2026-12-07). This manifest pins the
// SHA-256 of each file's content (line endings normalised to LF, as in tests/shows-and-attendance/tickets.test.mjs) so an accidental edit,
// rename, deletion or re-numbering fails here before it can reach a database. It complements, and does not replace,
// the database test (tests/db/baseline.test.mjs) and the real-Auth script (npm run test:auth), which check behaviour.
//
// Adding a migration: append a NEW file after the last one. It is not pinned here until it is applied to hosted V2;
// then add its line to this manifest in the same change that records it as applied. Never change an existing line.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

// The pinned files are read from their archive (supabase/migration-archive/chain-001), which holds them whether supabase/migrations still
// holds the chain or already holds the consolidated baseline; tests/infrastructure/migration-lineage.test.mjs checks that supabase/migrations
// holds exactly one lineage and that the archive equals the pins. This is the only line of this file changed since the pins were recorded.
const directory = new URL('../../supabase/migration-archive/chain-001/', import.meta.url)

const applied = {
  '20261205000000_v2_baseline.sql': 'f72125f805cbceccba09a239c92941db0e2497aaebf0e8c08b42e06b1af5079b',
  '20261205120000_user_badges_own_rows.sql': 'fe5ea26a5e3864f1e8c533fb0242d405070f21d0cbb19207555f8648e6938c55',
  '20261205130000_show_ticket_provider.sql': '156cd82bd67daa9c4b7a99d0bbb57d39a8b6fefe534a49331c36dfe028ce17a0',
  '20261205140000_member_ticket_status.sql': '8058d1290d4eba52de9611ff287efd2be43086cedb2fe90049e9fe549e2e3be2',
  '20261205150000_rsvp_not_going_resets_ticket.sql': '2b7688aede731ef114aa614757c68973ee47137fff4c310ab4c72d87fad62a38',
  '20261205160000_ticket_status_minimize_rsvp_validation.sql': '519b694871844c9497416929d89b2d7e7369512c2594daac788f5fec1d32eb7a',
  '20261205170000_ticket_question_reopens_on_not_going.sql': 'b6326e248a7a072379ddd97f0092c7b16c20852ce7335006b18e35c56c6470f3',
  '20261205180000_show_series.sql': '8bfe8f882f227b53677df80c94d7c1c215726bf5a01933f3de92304e71f05d46',
  '20261206000000_artist_identities.sql': '306a6114cecbbf71b2075ebb494887b97d95f7cf3295c9d2fa7dc519e89b191c',
  '20261206010000_venue_identities.sql': '417278bfa34b3a01d037a93186f1935aa26fce649c76f64503d4efd2c9d342f9',
  '20261206020000_member_usernames.sql': '1294b822dd989ff716d8bb55db9ffc7bbd5a04039e40775c83c5cba8f10726b7',
  '20261206030000_member_profiles.sql': '4bd7772c64c6aa3cd149a58401e3be5facfd2902226b1bfa8676cfc20ce26d03',
  '20261206040000_member_badges_unlocked_secrets.sql': '79b2fd458323bc31eb1e47606cc30e16e7a88905aa5fc7e34f07104b8ae26d74',
  '20261206050000_member_preferences.sql': '4b21c668e73a711ff5e4b404ccedd02d490fd1620769d29640b13023bfc5be95',
  '20261207051159_badge_lineup_read.sql': '867b71712b92d82b547e2d506494d2d4c657deb088d679770efd140d5c298d11',
  '20261207120000_lineup_entry_ids.sql': '591c911ca54426fc130686cd39df9fadabed402cdbdb51706830e693cce9f226',
  '20261207130000_attendance_selections.sql': '5138d2d2e03b007dff2129bf5022f2a1af618082117fe15fe5464e1fea3bd5a8',
  '20261207140000_global_search.sql': '53938f76c33ae9b2c1cc36b463f35f6b3e4bf3e74cde059cd034f77f0fa4e949',
  '20261207162728_event_group_type.sql': '820c29cf30ddde4de71911805e708ad57b5c48af9f95cf12731fe159c98ae24a',
  '20261207174410_audit_log.sql': '4f712f5cf810ff184410fdd16eec4387b04bdbf43df86c4fd717d73e7b35a476',
  '20261207230000_badge_redesign.sql': '8a554aaf13cf9c49eb3c94274f18d92c616c91b47f2fa654e792e036b7c3e738',
  '20261208120000_release_credits.sql': 'f68d7a2ebc288d73f708aa95cd3504578677d02448c19e363e83d97532b2ab59',
  '20261208130000_badge_date_corrections.sql': '45e298f994943c665c230215a3f721f8a7529303d3665e2ccbbd72464b10fdd0',
  '20261208140000_entity_slugs.sql': 'ec985bbd8ce6c7fa27fd34b78898ef0acb550893fea8a7913f141ff661af6b14',
  '20261208150000_member_introduction.sql': '6caccf902aa8a3ae346d9a84b020eb1a21199d4a922c77d67ff7e7371c0d99d3',
  '20261208170000_show_import.sql': '862153ab2cc3c7a683dc3be01623116a6effb6e942f3ca514c19a507ef1e5e07',
  '20261208180000_show_import_enrichment.sql': '040535b534c1dcc347b4fcb639a2bd875eb77b01824adf90835b4907fd3c4e35',
  '20261209120000_show_cost_batch_save.sql': 'b0ddf60dee95cd46a0cf3004eaed76132a25b50edb9d538b72d96d736244de66',
  '20261209130000_secret_badge_revocation.sql': '218964cdecf7844ee2a288da93731156af2c73bfc89e5e9c2bf3e550f44752ef',
  '20261209140000_secret_badge_reactivation.sql': 'd134c9a71e1bd9b619d8783ecd0af269cf551ab2618266c68d959a527d825c74',
  '20261209150000_artist_apple_music.sql': 'a824af0c1a9eb03b77697b243d9884e6e878ccf40ecbcb79d752834ad532a786',
  '20261209170000_release_apple_music.sql': 'bf04d55dda3b694f7a209d2764953dd6f8b547049856c175c6558fcfc18dd864',
  '20261209190000_administration_expansion.sql': 'bdc371c7b9e5dcf9121c8d6134f2f1cc6c1d01b202d096fc03aa16d190cd58eb',
  '20261210120000_artist_identity_guard.sql': '1e2c217c34025546bbc75e9c19c031a5242bdbe0724d0f901bf2142e473de765',
  '20261210130000_close_discord_rsvp_sync.sql': 'e7b061532b544c84ca04a59fa4367a199d4c51c71855e7ce11dd921bd3449712',
  '20261210150000_historical_reconciliation.sql': '18c865f291a730f69279f6a0d31a03ba1647f2a4392341754517e478d8bd68ae',
  '20261210160000_primary_session_gate.sql': '2f5bb554990984c5ca4bc85e7a5558666d7f467fdb06b95bd48e4ec081dbce0e',
  '20261210170000_performance_indexes.sql': 'f20b6f82376942856538e27178d72090739201ad92bf929d34b7162efb41b739',
  '20261211120000_production_finalization.sql': '75c2b9e4942553508f5ce9406b934b16d9f51f665fcc1080efa1bb860877c1eb',
  '20261211130000_member_removal_lifecycle.sql': '1109e3a1169438d4448deff3e5be71abc7228d05785b55eeb661cf6ec17b2f7c',
  '20261211140000_deployment_identity.sql': 'b981ae6627ec295715c19049d90bca27886bd9f51bf8a62706d3ca53ae570410',
}

const digest = (name) => createHash('sha256')
  .update(readFileSync(new URL(name, directory), 'utf8').replace(/\r\n/g, '\n'))
  .digest('hex')

test('migrations: every applied migration file is byte-for-byte as applied to hosted V2', () => {
  for (const [name, expected] of Object.entries(applied)) {
    assert.equal(digest(name), expected, `${name} changed: an applied migration is never edited, add a roll-forward file instead`)
  }
})

test('migrations: nothing is missing, renamed or inserted among the applied versions; new files only come after them', () => {
  const files = readdirSync(directory).filter((name) => name.endsWith('.sql')).sort()
  for (const name of files) assert.match(name, /^\d{14}_[a-z0-9_]+\.sql$/, `${name} is not named YYYYMMDDHHMMSS_description.sql`)
  const pinned = Object.keys(applied).sort()
  const last = pinned[pinned.length - 1]
  assert.deepEqual(files.filter((name) => name <= last), pinned, 'the applied migrations are exactly the pinned files, in order')
})
