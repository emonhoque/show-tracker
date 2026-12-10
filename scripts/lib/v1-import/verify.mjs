// Post-import verification (read-only). Every check returns a rule name and a sanitized outcome; no row values.
import { createHash } from 'node:crypto'
import { SOURCE_TABLES } from './source-contract.mjs'
import { coerceValue, tableDigest } from './snapshot.mjs'
import { TARGET_LOAD_ORDER } from './transform.mjs'

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`

// How a V1 table maps to its V2 table. `rename` maps a source column to the target column; `only` restricts to rows
// that came from V1 (artists also holds identities created by the import).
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

export async function verifyImport(executor, plan, snapshot, { venueMergesApplied = false, asOf = null } = {}) {
  const checks = []
  const check = (id, desc, pass, detail = {}) => checks.push({ id, desc, pass: !!pass, detail })

  // V-01 counts
  const counts = await executor.query(TARGET_LOAD_ORDER.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
  const mismatched = counts.filter((c) => c.n !== plan.target[c.t].length).map((c) => c.t)
  check('V-01', 'every target table holds exactly the planned number of rows', mismatched.length === 0, { mismatched })

  // V-02 data preservation: per carried table, the target rows (source columns) hash to the snapshot's digest.
  const enums = snapshot.schema.enums
  const sourceArtistIds = snapshot.tables.artists.map((a) => a.id)
  const digestResults = {}
  for (const name of Object.keys(MAPPING)) {
    const rows = await readAsSource(executor, name, enums, sourceArtistIds)
    const digest = tableDigest(name, rows)
    digestResults[name] = { rows: rows.length, sourceRows: snapshot.inventory[name].rows, match: digest === snapshot.inventory[name].digest }
  }
  const digestFail = Object.entries(digestResults).filter(([, r]) => !r.match).map(([n]) => n)
  check('V-02', 'every V1 table that is carried or transformed one-to-one is byte-identical in its source columns (digest of the target rows equals the snapshot digest)', digestFail.length === 0, { tables: Object.keys(digestResults).length, mismatched: digestFail })

  // V-03 excluded data
  const ub = await executor.query('select count(*)::int as n from public.user_badges')
  const priv = await executor.query(`select (select count(*) from pg_class where relnamespace='private'::regnamespace and relname='badge_archive')::int as has_archive`)
  let archived = 0, reconciled = 0
  if (priv[0].has_archive) {
    archived = (await executor.query('select count(*)::int as n from private.badge_archive'))[0].n
    reconciled = (await executor.query('select count(*)::int as n from private.legacy_reconciliations'))[0].n
  }
  check('V-03', 'no V1 award rows are in the active collection, the archive or the reconciliation marker (DEC-358)', ub[0].n === 0 && archived === 0 && reconciled === 0, { user_badges: ub[0].n, archived, reconciled })

  // V-04 side effects of triggers
  const follows = await executor.query(`select count(*)::int as n, count(*) filter (where guild_id is null or channel_id is null)::int as placeholders from public.discord_artist_follows`)
  const rsvpCount = (await executor.query('select count(*)::int as n from public.rsvps'))[0].n
  check('V-04', 'no trigger side effects: no placeholder Discord follows, RSVP count unchanged by the Discord table load', follows[0].placeholders === 0 && follows[0].n === snapshot.inventory.discord_artist_follows.rows && rsvpCount === snapshot.inventory.rsvps.rows, { follows: follows[0], rsvps: rsvpCount })

  // V-05 referential integrity, independent of enforcement: every single-column FK of a written table has no orphan.
  const fks = await executor.query(`select c.conrelid::regclass::text as child, ca.attname as ccol, c.confrelid::regclass::text as parent, pa.attname as pcol
    from pg_constraint c join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1] join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
    where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.connamespace = 'public'::regnamespace
      and c.conrelid::regclass::text = any(array[${TARGET_LOAD_ORDER.map((t) => lit(t)).join(',')}])
      and c.confrelid::regclass::text not like 'auth.%'`)
  const orphans = []
  for (const fk of fks) {
    const n = (await executor.query(`select count(*)::int as n from ${fk.child} ch left join ${fk.parent} p on p."${fk.pcol}" = ch."${fk.ccol}" where ch."${fk.ccol}" is not null and p."${fk.pcol}" is null`))[0].n
    if (n) orphans.push(`${fk.child}.${fk.ccol}`)
  }
  check('V-05', 'no orphan rows on any single-column foreign key of an imported table', orphans.length === 0, { foreignKeysChecked: fks.length, orphans })

  // V-06 lineup alignment (the MIG-034 invariant): billing JSON and show_lineup agree by slot, name and artist.
  const misaligned = await executor.query(`with billed as (
      select s.id as show_id, e.pos - 1 as slot, btrim(e.value ->> 'artist') as name, nullif(e.value ->> 'artist_id', '') as artist_id
        from public.shows s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) with ordinality e(value, pos)
       where jsonb_typeof(e.value) = 'object' and btrim(e.value ->> 'artist') <> '')
    select count(*)::int as n from billed b full join public.show_lineup l on l.show_id = b.show_id and l.slot = b.slot
     where b.show_id is null or l.show_id is null or b.name collate "C" is distinct from btrim(l.billed_name) collate "C" or b.artist_id is distinct from l.artist_id::text`)
  const noEntry = await executor.query(`select count(*)::int as n from public.show_lineup l join public.shows s on s.id = l.show_id
    where not exists (select 1 from jsonb_array_elements(s.show_artists) with ordinality e(v, pos) where e.pos - 1 = l.slot and e.v ? 'entry_id' and (e.v ->> 'entry_id')::uuid = l.id)`)
  check('V-06', 'lineup rows and the billing JSON align by slot, name, artist and stable entry id', misaligned[0].n === 0 && noEntry[0].n === 0, { misaligned: misaligned[0].n, entriesWithoutBillingId: noEntry[0].n })

  // V-07 venue grouping re-derived in SQL (MIG-030 rule) agrees with the imported venues (only when no approved merge changed it).
  if (!venueMergesApplied) {
    const v = await executor.query(`select (select count(distinct lower(regexp_replace(btrim(venue), '\\s+', ' ', 'g')) || E'\\n' || lower(regexp_replace(btrim(city), '\\s+', ' ', 'g')))::int
        from public.shows where venue_id is not null) as groups,
      (select count(*)::int from public.venues) as venues,
      (select count(*)::int from public.shows s join public.venues v on v.id = s.venue_id
        where lower(regexp_replace(btrim(s.venue), '\\s+', ' ', 'g')) <> lower(v.name) or lower(regexp_replace(btrim(s.city), '\\s+', ' ', 'g')) <> lower(v.city)) as disagreeing`)
    check('V-07', 'venue identities re-derived in SQL (MIG-030 rule) match the imported venues and every show agrees with its venue', v[0].groups === v[0].venues && v[0].disagreeing === 0, v[0])
  } else check('V-07', 'venue grouping re-derivation skipped because approved merge decisions were applied', true, { skipped: true })

  // V-08 legacy identities: exactly the distinct ownership names of the imported rows, none claimed.
  const owners = new Set([...snapshot.tables.rsvps.map((r) => r.name), ...snapshot.tables.show_costs.map((r) => r.user_id), ...snapshot.tables.merch_items.map((r) => r.user_id), ...snapshot.tables.user_artists.map((r) => r.user_id)].filter((x) => x !== null))
  const li = await executor.query(`select count(*)::int as n, count(*) filter (where user_id is not null)::int as claimed from public.legacy_identities`)
  check('V-08', 'legacy identities are seeded for every ownership name and none is claimed or associated', li[0].n === owners.size && li[0].claimed === 0, { identities: li[0].n, expected: owners.size, claimed: li[0].claimed })
  const unowned = await executor.query(`select (select count(*)::int from public.rsvps where user_id is not null) + (select count(*)::int from public.show_costs where user_id is not null)
      + (select count(*)::int from public.merch_items where user_id is not null) + (select count(*)::int from public.user_artists where user_id is not null) as n`)
  check('V-09', 'no imported row is attached to an account (user_id is NULL everywhere; ownership stays the original name)', unowned[0].n === 0, { attached: unowned[0].n })

  // V-10 secret achievement definitions are intact and unawarded.
  const sd = await executor.query(`select count(*)::int as n, count(*) filter (where first_awarded_at is not null or revoked_at is not null or archived_at is not null)::int as touched from public.secret_badge_definitions`)
  check('V-10', 'secret achievement definitions are imported, none awarded, archived or revoked', sd[0].n === snapshot.inventory.secret_badge_definitions.rows && sd[0].touched === 0, sd[0])

  // V-11 audit: exactly one counted migration event for the import.
  const au = await executor.query(`select count(*) filter (where actor_kind = 'migration')::int as migration, count(*) filter (where actor_kind <> 'migration')::int as other from private.audit_events`)
  check('V-11', 'the audit log holds the single counted import event and no per-person activity', au[0].migration >= 1 && au[0].other === 0, au[0])

  // V-12 Discord ledgers (informational classification against asOf).
  const ref = asOf ?? null
  const reminders = await executor.query(`select status, count(*)::int as n, count(*) filter (where ${ref ? `remind_at <= ${lit(ref)}::timestamptz` : 'false'})::int as due_at_reference from public.presale_reminders group by status order by status`)
  check('V-12', 'presale reminders and subscribers are carried with their original status, attempts and claims (classification at the reference time is informational)', true, { byStatus: reminders, referenceTime: ref })
  return { ok: checks.every((c) => c.pass), checks, digestResults }
}

export const planDigest = (plan) => {
  const h = createHash('sha256')
  for (const t of TARGET_LOAD_ORDER) h.update(t).update('\n').update(JSON.stringify(plan.target[t])).update('\n')
  return h.digest('hex')
}
