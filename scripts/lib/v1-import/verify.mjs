// Import verification. ONE implementation, used twice:
//   - before COMMIT, inside the load transaction and session (phase "pre-commit"), where any failed check rolls the import back;
//   - after COMMIT, by the standalone read-only `verify` command (phase "post-commit"), which has no pre-import baseline.
// Every check returns a rule name and a sanitized outcome (counts, never row values). A check that cannot be evaluated in a
// phase is listed under `notEvaluated`; it is never reported as passed.
import { createHash } from 'node:crypto'
import { SOURCE_TABLES } from './source-contract.mjs'
import { coerceValue, tableDigest } from './snapshot.mjs'
import { TARGET_LOAD_ORDER, venueGroupKey } from './transform.mjs'
import { LOAD_COLUMNS, GUARDED_TABLES } from './load-script.mjs'

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/
const IMPORT_LABEL_PREFIX = 'v1-import '

/**
 * The checks, and how each is established.
 * independent: evaluated by its own query against the target using data derived from the snapshot (not from the plan);
 * plan: compares the target with the deterministic plan. A stated dependency on another check is written in the description.
 */
export const CHECK_CATALOG = {
  'V-01': { basis: 'independent', desc: 'every imported table holds exactly the planned number of rows' },
  'V-02': { basis: 'independent', desc: 'every carried V1 table is identical in its source columns (digest of the target rows equals the snapshot digest)' },
  'V-03': { basis: 'independent', desc: 'no V1 award rows exist in the active collection, the archive or the reconciliation marker (DEC-358)' },
  'V-04': { basis: 'independent', desc: 'trigger side effects: no placeholder Discord follows and no RSVP created by the Discord table load' },
  'V-05': { basis: 'independent', desc: 'no orphan on any foreign key (single or composite) of an imported table, constraints identified by schema and relation identity' },
  'V-06': { basis: 'independent', desc: 'lineup rows and the billing JSON agree by slot, name, role, artist and stable entry id' },
  'V-07': { basis: 'independent', desc: 'venue identities match the venue rule re-derived from the snapshot (and the approved merge decisions): same partition of shows, no extra venues' },
  'V-08': { basis: 'independent', desc: 'legacy identities are exactly the ownership-bearing names of the snapshot, none claimed; the Discord-only name stays in its historical records only' },
  'V-09': { basis: 'independent', desc: 'no imported row, invitation mapping or Auth user is attached to an account (ownership stays the original name)' },
  'V-10': { basis: 'independent', desc: 'secret achievement definitions are imported, none awarded, archived or revoked' },
  'V-11': { basis: 'independent', desc: 'exactly one import audit event for this run, whose counted rows equal the plan, and no other audit activity' },
  'V-12': { basis: 'independent', desc: 'presale reminders and subscribers: statuses, attempts, claims, sends, errors and subscriber totals equal the snapshot (row-level equality relies on V-02)' },
  'V-13': { basis: 'plan', desc: 'every column the importer wrote, in every table, equals the plan row for row (derived links, identities, venue ids, flags included)' },
  'V-14': { basis: 'independent', desc: 'artist identities: tracked artists unchanged, inactive identities are exactly the untracked Spotify ids (plus approved manual identities), every lineup link follows the exact-id rule or an approved decision' },
  'V-15': { basis: 'independent', desc: 'trigger states on every imported table are enabled and equal their pre-import state' },
}

// How a V1 table maps to its V2 table. `rename` maps a source column to the target column.
const MAPPING = {
  artists: { table: 'artists', onlySource: true },
  discord_annual_posts: { table: 'discord_annual_posts' },
  discord_artist_follows: { table: 'discord_artist_follows' },
  discord_release_posts: { table: 'discord_release_posts' },
  discord_rsvps: { table: 'discord_rsvps' },
  discord_user_mapping: { table: 'discord_user_mapping' },
  merch_item_images: { table: 'merch_item_images' },
  merch_items: { table: 'merch_items', rename: { user_id: 'legacy_user_name' } },
  presale_guild_settings: { table: 'presale_guild_settings' },
  presale_reminder_subscribers: { table: 'presale_reminder_subscribers' },
  presale_reminders: { table: 'presale_reminders' },
  releases: { table: 'releases' },
  rsvps: { table: 'rsvps' },
  secret_badge_definitions: { table: 'secret_badge_definitions' },
  show_costs: { table: 'show_costs', rename: { user_id: 'legacy_user_name' } },
  shows: { table: 'shows', normalizeShowArtists: true },
  user_artists: { table: 'user_artists', rename: { user_id: 'legacy_user_name' } },
}

const selectExpr = (col, type) => {
  const c = `"${col}"`
  if (type === 'bool') return `(case when ${c} then 't' when not ${c} then 'f' end) as ${c}`
  return `${c}::text as ${c}`
}

const stripAdded = (elem) => {
  if (elem === null || typeof elem !== 'object' || Array.isArray(elem)) return elem
  const rest = { ...elem }
  delete rest.artist_id
  delete rest.entry_id
  return rest
}

async function readAsSource(executor, name, enums, sourceIds) {
  const spec = SOURCE_TABLES[name], m = MAPPING[name]
  const cols = Object.keys(spec.columns)
  const select = cols.map((c) => selectExpr(m.rename?.[c] ?? c, spec.columns[c]).replace(/ as "[^"]+"$/, ` as "${c}"`)).join(', ')
  const where = m.onlySource ? ` where id = any(array[${sourceIds.map(lit).join(',')}]::uuid[])` : ''
  const rows = await executor.query(`select ${select} from public.${m.table}${where}`)
  return rows.map((r) => cols.map((c) => {
    const v = coerceValue(r[c], spec.columns[c], enums)
    if (v.issue) throw new Error(`target value of ${name}.${c} is not readable as the source type (${v.issue})`)
    if (m.normalizeShowArtists && c === 'show_artists' && Array.isArray(v.value)) return v.value.map(stripAdded)
    return v.value
  }))
}

/** Every trigger on an imported table, internal (foreign-key) ones included, with its enabled state. */
export async function triggerStates(executor) {
  const rows = await executor.query(`select cn.nspname || '.' || c.relname || ':' || g.tgname as k, g.tgenabled::text as e
    from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace cn on cn.oid = c.relnamespace
    where cn.nspname = 'public' and c.relname = any(array[${GUARDED_TABLES.map(lit).join(',')}]) order by 1`)
  return Object.fromEntries(rows.map((r) => [r.k, r.e]))
}

/** State captured inside the load transaction before the first insert; the pre-commit checks compare against it. */
export async function captureBaseline(executor) {
  const events = await executor.query(`select count(*) filter (where actor_kind = 'migration')::int as migration, count(*) filter (where actor_kind <> 'migration')::int as other from private.audit_events`)
  const auth = await executor.query('select count(*)::int as n from auth.users')
  return { migrationEvents: events[0].migration, otherEvents: events[0].other, triggers: await triggerStates(executor), authUsers: auth[0].n }
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function sortKeys(v) {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(sortKeys)
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
}

/**
 * @param {object} executor  query(sql) -> rows; every call runs in the session the caller holds
 * @param {{ target: object, report: object }} plan
 * @param {{ tables: object, inventory: object, schema: object }} snapshot
 * @param {{ phase?: 'pre-commit'|'post-commit', label?: string|null, baseline?: object|null, manifests?: object, asOf?: string|null }} options
 */
export async function verifyImport(executor, plan, snapshot, { phase = 'post-commit', label = null, baseline = null, manifests = {}, asOf = null } = {}) {
  const checks = []
  const notEvaluated = []
  const check = (id, pass, detail = {}) => checks.push({ id, desc: CHECK_CATALOG[id].desc, basis: CHECK_CATALOG[id].basis, pass: pass === true, detail })
  const skip = (id, reason) => notEvaluated.push({ id, reason })
  const merges = (manifests.venueDecisions?.applied ?? []).filter((d) => d.kind === 'merge_groups')
  const artistDecisions = manifests.artistDecisions?.applied ?? []

  // V-01 counts
  const counts = await executor.query(TARGET_LOAD_ORDER.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
  const mismatched = counts.filter((c) => c.n !== plan.target[c.t].length).map((c) => c.t)
  check('V-01', counts.length === TARGET_LOAD_ORDER.length && mismatched.length === 0, { tables: counts.length, mismatched })

  // V-02 source preservation
  const enums = snapshot.schema.enums
  const sourceArtistIds = snapshot.tables.artists.map((a) => a.id)
  const digestResults = {}
  for (const name of Object.keys(MAPPING)) {
    const rows = await readAsSource(executor, name, enums, sourceArtistIds)
    digestResults[name] = { rows: rows.length, sourceRows: snapshot.inventory[name].rows, match: tableDigest(name, rows) === snapshot.inventory[name].digest }
  }
  const digestFail = Object.entries(digestResults).filter(([, r]) => !r.match).map(([n]) => n)
  check('V-02', digestFail.length === 0, { tables: Object.keys(digestResults).length, mismatched: digestFail })

  // V-03 excluded awards
  const ub = await executor.query('select count(*)::int as n from public.user_badges')
  const priv = await executor.query(`select count(*)::int as n from pg_class where relnamespace = 'private'::regnamespace and relname in ('badge_archive', 'legacy_reconciliations')`)
  let archived = 0, reconciled = 0
  if (priv[0].n === 2) {
    archived = (await executor.query('select count(*)::int as n from private.badge_archive'))[0].n
    reconciled = (await executor.query('select count(*)::int as n from private.legacy_reconciliations'))[0].n
  }
  check('V-03', ub[0].n === 0 && archived === 0 && reconciled === 0, { user_badges: ub[0].n, archived, reconciled, archiveTablesPresent: priv[0].n === 2 })

  // V-04 trigger side effects
  const follows = await executor.query(`select count(*)::int as n, count(*) filter (where guild_id is null or channel_id is null)::int as placeholders from public.discord_artist_follows`)
  const rsvpCount = (await executor.query('select count(*)::int as n from public.rsvps'))[0].n
  check('V-04', follows[0].placeholders === 0 && follows[0].n === snapshot.inventory.discord_artist_follows.rows && rsvpCount === snapshot.inventory.rsvps.rows, { follows: follows[0], rsvps: rsvpCount })

  // V-05 referential integrity. Constraints are found by schema and relation identity (pg_class + pg_namespace), never by
  // regclass text, so the search_path cannot change what is checked. Composite keys are checked column by column.
  const fks = await executor.query(`select cn.nspname as cs, cc.relname as ct, pn.nspname as ps, pc.relname as pt,
      (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as ccols,
      (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as pcols
    from pg_constraint c join pg_class cc on cc.oid = c.conrelid join pg_namespace cn on cn.oid = cc.relnamespace
      join pg_class pc on pc.oid = c.confrelid join pg_namespace pn on pn.oid = pc.relnamespace
    where c.contype = 'f' and cn.nspname = 'public' and cc.relname = any(array[${GUARDED_TABLES.map(lit).join(',')}])`)
  const orphans = []
  let checked = 0, composite = 0, toAuth = 0
  for (const fk of fks) {
    if (fk.ps === 'auth') { toAuth++; continue } // user_id columns stay NULL in this import (V-09 proves it)
    const cond = fk.ccols.map((c, i) => `ch.${ident(c)} = p.${ident(fk.pcols[i])}`).join(' and ')
    const notNull = fk.ccols.map((c) => `ch.${ident(c)} is not null`).join(' and ') // MATCH SIMPLE: a NULL column exempts the row
    const n = (await executor.query(`select count(*)::int as n from ${ident(fk.cs)}.${ident(fk.ct)} ch where ${notNull} and not exists (select 1 from ${ident(fk.ps)}.${ident(fk.pt)} p where ${cond})`))[0].n
    checked++
    if (fk.ccols.length > 1) composite++
    if (n) orphans.push(`${fk.ct}.${fk.ccols.join('+')}`)
  }
  const REQUIRED_FKS = [['show_lineup', 'show_id', 'shows'], ['show_lineup', 'artist_id', 'artists'], ['shows', 'venue_id', 'venues'], ['rsvps', 'show_id', 'shows'], ['show_costs', 'show_id', 'shows'], ['merch_item_images', 'merch_item_id', 'merch_items'], ['discord_release_posts', 'release_id', 'releases']]
  const absent = REQUIRED_FKS.filter(([t, c, p]) => !fks.some((f) => f.ct === t && f.ccols.length === 1 && f.ccols[0] === c && f.pt === p)).map(([t, c]) => `${t}.${c}`)
  check('V-05', orphans.length === 0 && checked >= REQUIRED_FKS.length && absent.length === 0, { foreignKeysChecked: checked, composite, toAuthSkipped: toAuth, expectedConstraintsAbsent: absent, orphans })

  // V-06 lineup alignment (the MIG-034 invariant) plus role and stable id
  const ROLE = `case when e.value ->> 'position' in ('Headliner', 'Support', 'Local') then e.value ->> 'position' end`
  const misaligned = await executor.query(`with billed as (
      select s.id as show_id, e.pos - 1 as slot, btrim(e.value ->> 'artist') as name, nullif(e.value ->> 'artist_id', '') as artist_id, ${ROLE} as role
        from public.shows s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) with ordinality e(value, pos)
       where jsonb_typeof(e.value) = 'object' and btrim(e.value ->> 'artist') <> '')
    select count(*)::int as n from billed b full join public.show_lineup l on l.show_id = b.show_id and l.slot = b.slot
     where b.show_id is null or l.show_id is null or b.name collate "C" is distinct from btrim(l.billed_name) collate "C" or b.artist_id is distinct from l.artist_id::text
        or b.role is distinct from l.billing::text`)
  const noEntry = await executor.query(`select count(*)::int as n from public.show_lineup l join public.shows s on s.id = l.show_id
    where not exists (select 1 from jsonb_array_elements(s.show_artists) with ordinality e(v, pos) where e.pos - 1 = l.slot and e.v ? 'entry_id' and (e.v ->> 'entry_id')::uuid = l.id)`)
  check('V-06', misaligned[0].n === 0 && noEntry[0].n === 0, { misaligned: misaligned[0].n, entriesWithoutBillingId: noEntry[0].n })

  // V-07 venues: the partition of shows into venues re-derived from the snapshot and the approved merge decisions.
  const mergeInto = new Map()
  for (const d of merges) for (const g of d.merge) mergeInto.set(g, d.into)
  const expectedKey = new Map(snapshot.tables.shows.map((s) => { const k = venueGroupKey(s); return [s.id, k === null ? null : (mergeInto.get(k) ?? k)] }))
  const showVenues = await executor.query('select id, venue_id from public.shows')
  const venueRows = await executor.query('select id from public.venues')
  const keyToVenue = new Map(), venueToKey = new Map()
  let partitionBad = 0
  for (const s of showVenues) {
    const key = expectedKey.get(s.id)
    if (key === undefined) { partitionBad++; continue }
    if (key === null) { if (s.venue_id !== null) partitionBad++; continue }
    if (s.venue_id === null) { partitionBad++; continue }
    if (keyToVenue.has(key) && keyToVenue.get(key) !== s.venue_id) partitionBad++
    if (venueToKey.has(s.venue_id) && venueToKey.get(s.venue_id) !== key) partitionBad++
    keyToVenue.set(key, s.venue_id); venueToKey.set(s.venue_id, key)
  }
  const expectedVenueCount = new Set([...expectedKey.values()].filter(Boolean)).size
  const detail7 = { shows: showVenues.length, expectedVenues: expectedVenueCount, venues: venueRows.length, partitionDisagreements: partitionBad, approvedMerges: merges.length }
  let sqlRule = true
  if (merges.length === 0) {
    // Without approved merges the venue rule is also re-derived in SQL, a second implementation of MIG-030.
    const v = await executor.query(`select (select count(distinct lower(regexp_replace(btrim(venue), '\\s+', ' ', 'g')) || E'\\n' || lower(regexp_replace(btrim(city), '\\s+', ' ', 'g')))::int from public.shows where venue_id is not null) as groups,
      (select count(*)::int from public.shows s join public.venues v on v.id = s.venue_id
        where lower(regexp_replace(btrim(s.venue), '\\s+', ' ', 'g')) <> lower(v.name) or lower(regexp_replace(btrim(s.city), '\\s+', ' ', 'g')) <> lower(v.city)) as disagreeing`)
    sqlRule = v[0].groups === venueRows.length && v[0].disagreeing === 0
    detail7.sqlDerivation = { groups: v[0].groups, disagreeing: v[0].disagreeing }
  }
  check('V-07', partitionBad === 0 && venueRows.length === expectedVenueCount && venueToKey.size === venueRows.length && sqlRule, detail7)

  // V-08 legacy identities: the exact set of ownership-bearing names, none claimed or invited.
  const ownership = new Set([...snapshot.tables.rsvps.map((r) => r.name), ...snapshot.tables.show_costs.map((r) => r.user_id), ...snapshot.tables.merch_items.map((r) => r.user_id), ...snapshot.tables.user_artists.map((r) => r.user_id)].filter((x) => x !== null))
  const discordNames = new Set(snapshot.tables.discord_user_mapping.map((m) => m.user_name).filter((x) => x !== null))
  const historical = new Set([...ownership, ...discordNames])
  const discordOnly = [...discordNames].filter((n) => !ownership.has(n))
  const li = await executor.query('select legacy_name, user_id, claimed_at, claimed_via_invitation_id from public.legacy_identities')
  const seeded = new Set(li.map((r) => r.legacy_name))
  const missing = [...ownership].filter((n) => !seeded.has(n)).length
  const extra = [...seeded].filter((n) => !ownership.has(n)).length
  const claimed = li.filter((r) => r.user_id !== null || r.claimed_at !== null || r.claimed_via_invitation_id !== null).length
  const discordOnlyPreserved = discordOnly.length === 0 ? 0 : (await executor.query(`select count(distinct user_name)::int as n from public.discord_user_mapping where user_name = any(array[${discordOnly.map(lit).join(',')}]::text[])`))[0].n
  const discordOnlySeeded = discordOnly.filter((n) => seeded.has(n)).length
  check('V-08', li.length === seeded.size && missing === 0 && extra === 0 && claimed === 0 && discordOnlySeeded === 0 && discordOnlyPreserved === discordOnly.length,
    { historicalIdentifiers: historical.size, ownershipIdentitiesExpected: ownership.size, seeded: seeded.size, missing, unexpected: extra, claimed, discordOnlyIdentifiers: discordOnly.length, discordOnlyPreservedInDiscordRecords: discordOnlyPreserved, discordOnlySeededAsClaimable: discordOnlySeeded })

  // V-09 no association
  const attached = await executor.query(`select (select count(*)::int from public.rsvps where user_id is not null) + (select count(*)::int from public.show_costs where user_id is not null)
      + (select count(*)::int from public.merch_items where user_id is not null) + (select count(*)::int from public.user_artists where user_id is not null) as rows,
    (select count(*)::int from public.invitation_legacy_identities i join public.legacy_identities l on l.id = i.legacy_identity_id) as invitation_mappings`)
  let authOk = true
  const detail9 = { attachedRows: attached[0].rows, invitationMappings: attached[0].invitation_mappings }
  if (baseline) {
    const au = (await executor.query('select count(*)::int as n from auth.users'))[0].n
    authOk = au === baseline.authUsers; detail9.authUsersCreated = au - baseline.authUsers
  } else detail9.authUsersCreated = 'not evaluated after commit'
  check('V-09', attached[0].rows === 0 && attached[0].invitation_mappings === 0 && authOk, detail9)

  // V-10 secret achievement definitions
  const sd = await executor.query(`select count(*)::int as n, count(*) filter (where first_awarded_at is not null or revoked_at is not null or archived_at is not null)::int as touched from public.secret_badge_definitions`)
  check('V-10', sd[0].n === snapshot.inventory.secret_badge_definitions.rows && sd[0].touched === 0, sd[0])

  // V-11 audit: exactly one event for this run, with the planned counts
  const events = await executor.query(`select id, actor_kind, summary from private.audit_events where actor_kind = 'migration' and summary ->> 'label' like ${lit(IMPORT_LABEL_PREFIX + '%')}`)
  const mine = label === null ? events : events.filter((e) => e.summary?.label === label)
  const countsOk = mine.length === 1 && ['shows', 'venues', 'artists', 'show_lineup', 'secret_badge_definitions'].every((t) => mine[0].summary?.counts?.[t]?.created === plan.target[t].length)
  const all = await executor.query(`select count(*) filter (where actor_kind = 'migration')::int as migration, count(*) filter (where actor_kind <> 'migration')::int as other from private.audit_events`)
  let auditOk = mine.length === 1 && events.length === 1 && countsOk
  const detail11 = { importEvents: events.length, eventsForThisRun: mine.length, countedRowsMatchPlan: countsOk }
  if (baseline) {
    auditOk = auditOk && all[0].migration === baseline.migrationEvents + 1 && all[0].other === baseline.otherEvents
    detail11.otherEventsCreated = all[0].other - baseline.otherEvents
    detail11.migrationEventsCreated = all[0].migration - baseline.migrationEvents
  } else detail11.note = 'other audit activity since the import cannot be attributed after commit; not evaluated'
  check('V-11', auditOk, detail11)

  // V-12 presale ledgers, from the snapshot's own aggregates
  const agg = (rows) => {
    const byStatus = {}
    for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1
    return { byStatus, attempts: rows.reduce((a, r) => a + r.attempts, 0), claimed: rows.filter((r) => r.claimed_at !== null).length, sent: rows.filter((r) => r.sent_at !== null).length, errors: rows.filter((r) => r.last_error !== null).length }
  }
  const want12 = agg(snapshot.tables.presale_reminders)
  const got = await executor.query(`select status::text as status, count(*)::int as n, coalesce(sum(attempts), 0)::int as attempts, count(claimed_at)::int as claimed, count(sent_at)::int as sent, count(last_error)::int as errors from public.presale_reminders group by 1`)
  const have12 = { byStatus: Object.fromEntries(got.map((g) => [g.status, g.n])), attempts: got.reduce((a, g) => a + g.attempts, 0), claimed: got.reduce((a, g) => a + g.claimed, 0), sent: got.reduce((a, g) => a + g.sent, 0), errors: got.reduce((a, g) => a + g.errors, 0) }
  const subs = (await executor.query('select count(*)::int as n from public.presale_reminder_subscribers'))[0].n
  const guilds = (await executor.query('select count(*)::int as n from public.presale_guild_settings'))[0].n
  check('V-12', sameJson(sortKeys(want12), sortKeys(have12)) && subs === snapshot.tables.presale_reminder_subscribers.length && guilds === snapshot.tables.presale_guild_settings.length,
    { reminders: snapshot.tables.presale_reminders.length, subscribers: subs, statusesMatch: sameJson(sortKeys(want12.byStatus), sortKeys(have12.byStatus)), attemptsClaimsSendsErrorsMatch: want12.attempts === have12.attempts && want12.claimed === have12.claimed && want12.sent === have12.sent && want12.errors === have12.errors })
  const reminders = await executor.query(`select status::text as status, count(*)::int as n, count(*) filter (where ${asOf ? `remind_at <= ${lit(asOf)}::timestamptz` : 'false'})::int as due_at_reference from public.presale_reminders group by 1 order by 1`)
  const informational = [{ id: 'I-01', desc: 'reminders by status and how many were due at the reference time (a classification for the disposition step, not a check)', referenceTime: asOf, byStatus: reminders }]

  // V-13 the target equals the plan for every column written (PostgreSQL does the typing and the comparison)
  const planDiff = []
  for (const table of TARGET_LOAD_ORDER) {
    const cols = LOAD_COLUMNS[table]
    const slim = plan.target[table].map((r) => Object.fromEntries(cols.map((c) => [c, r[c] === undefined ? null : r[c]])))
    const body = JSON.stringify(slim)
    let tag = `pl${createHash('sha256').update(body).digest('hex').slice(0, 8)}`
    while (body.includes(`$${tag}$`)) tag += 'x'
    const planSet = `jsonb_populate_recordset(null::public.${table}, $${tag}$${body}$${tag}$::jsonb)`
    const proj = (alias) => cols.map((c) => (table === 'shows' && c === 'show_artists'
      ? `(case when jsonb_typeof(${alias}.show_artists) = 'array' then (select coalesce(jsonb_agg(case when jsonb_typeof(x.e) = 'object' then x.e - 'entry_id' else x.e end order by x.pos), '[]'::jsonb) from jsonb_array_elements(${alias}.show_artists) with ordinality x(e, pos)) else ${alias}.show_artists end) as show_artists`
      : `${alias}.${ident(c)}`)).join(', ')
    const n = (await executor.query(`select count(*)::int as n from (
        (select ${proj('p')} from ${planSet} p except all select ${proj('t')} from public.${table} t)
        union all
        (select ${proj('t')} from public.${table} t except all select ${proj('p')} from ${planSet} p)) d`))[0].n
    if (n) planDiff.push(table)
  }
  check('V-13', planDiff.length === 0, { tables: TARGET_LOAD_ORDER.length, tablesWithDifferences: planDiff })

  // V-14 artist identities, derived from the snapshot (not from the plan)
  const tracked = new Map(snapshot.tables.artists.filter((a) => a.spotify_id).map((a) => [a.spotify_id, a.id]))
  const sourceIds = new Set(snapshot.tables.artists.map((a) => a.id))
  const entrySpotify = (e) => (e && typeof e === 'object' && typeof e.spotify_id === 'string' ? e.spotify_id.replace(/^ +| +$/g, '') : '')
  const usableEntries = []
  for (const s of snapshot.tables.shows) {
    (Array.isArray(s.show_artists) ? s.show_artists : []).forEach((e, slot) => {
      const name = e && typeof e === 'object' && typeof e.artist === 'string' ? e.artist.replace(/^ +| +$/g, '') : ''
      if (name !== '') usableEntries.push({ show: s.id, slot, sp: entrySpotify(e) })
    })
  }
  const expectedInactive = new Set(usableEntries.filter((e) => SPOTIFY_ID.test(e.sp) && !tracked.has(e.sp)).map((e) => e.sp))
  const manualDecisions = artistDecisions.filter((d) => d.kind === 'create_manual_identity')
  const artistRows = await executor.query('select id, spotify_id, is_active, created_by, artist_name from public.artists')
  const created = artistRows.filter((a) => !sourceIds.has(a.id))
  const createdSpotify = created.filter((a) => a.spotify_id !== null)
  const createdManual = created.filter((a) => a.spotify_id === null)
  const identityOk = created.every((a) => a.is_active === false && a.created_by === null) &&
    createdSpotify.length === expectedInactive.size && createdSpotify.every((a) => expectedInactive.has(a.spotify_id)) && new Set(createdSpotify.map((a) => a.spotify_id)).size === createdSpotify.length &&
    createdManual.length === manualDecisions.length && manualDecisions.every((d) => createdManual.some((a) => a.artist_name === d.artist_name)) &&
    snapshot.tables.artists.every((a) => artistRows.some((r) => r.id === a.id && r.is_active === a.is_active))
  const decisionFor = new Map(artistDecisions.filter((d) => d.slot !== undefined).map((d) => [`${d.show_id}\n${d.slot}`, d]))
  const bySpotifyRow = new Map(artistRows.filter((a) => a.spotify_id).map((a) => [a.spotify_id, a]))
  const linkRows = await executor.query('select l.show_id, l.slot, l.artist_id from public.show_lineup l')
  const linkMap = new Map(linkRows.map((l) => [`${l.show_id}\n${l.slot}`, l.artist_id]))
  let wrongLinks = 0
  for (const e of usableEntries) {
    const k = `${e.show}\n${e.slot}`
    const d = decisionFor.get(k)
    let want
    if (d) want = d.kind === 'link_entry' ? bySpotifyRow.get(d.spotify_id)?.id : d.kind === 'create_manual_identity' ? createdManual.find((a) => a.artist_name === d.artist_name)?.id : null
    else want = SPOTIFY_ID.test(e.sp) ? bySpotifyRow.get(e.sp)?.id : null
    if ((want ?? null) !== (linkMap.get(k) ?? null)) wrongLinks++
  }
  check('V-14', identityOk && wrongLinks === 0 && linkRows.length === usableEntries.length,
    { tracked: snapshot.tables.artists.length, inactiveExpected: expectedInactive.size, inactiveFound: createdSpotify.length, manualExpected: manualDecisions.length, manualFound: createdManual.length, lineupRows: linkRows.length, lineupEntriesExpected: usableEntries.length, wrongLinks, identityRulesHold: identityOk })

  // V-15 trigger states
  const states = await triggerStates(executor)
  const notEnabled = Object.entries(states).filter(([, e]) => e !== 'O').map(([k]) => k.split(':')[0])
  const changed = baseline ? Object.keys({ ...states, ...baseline.triggers }).filter((k) => states[k] !== baseline.triggers[k]).length : null
  check('V-15', Object.keys(states).length > 0 && notEnabled.length === 0 && (changed === null || changed === 0),
    { triggersSeen: Object.keys(states).length, notInDefaultState: notEnabled.length, changedSincePreImport: changed ?? 'not evaluated after commit' })

  if (!baseline) {
    skip('V-09', 'the Auth user count is compared with the pre-import state, which exists only inside the load transaction (the other parts are checked)')
    skip('V-11', 'audit activity by others since the import cannot be separated from it after commit (the single import event and its counts are still checked)')
    skip('V-15', 'the pre-import trigger states are compared only inside the load transaction (the enabled state is still checked)')
  }
  return { ok: checks.every((c) => c.pass) && checks.length === Object.keys(CHECK_CATALOG).length, phase, checks, notEvaluated, informational, digestResults }
}

export const planDigest = (plan) => {
  const h = createHash('sha256')
  for (const t of TARGET_LOAD_ORDER) h.update(t).update('\n').update(JSON.stringify(plan.target[t])).update('\n')
  return h.digest('hex')
}
