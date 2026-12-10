// Private correction and approval manifests (DATABASE section 5.4 item 4).
//
// A manifest is JSON kept OUTSIDE Git. It is keyed on durable source facts (a source show id, a slot, the exact billed
// name), never on a V2 development id, and it carries provenance. A decision is applied only when its status is
// "approved" and it names who approved it and when; "proposed" decisions are validated and reported, never applied.
// A manifest marked "fixture": true is a hypothetical test mapping and is refused unless the caller says it is a test.
import { isUuid } from './ids.mjs'
import { venueGroupKey, billedNameKey } from './transform.mjs'

export const ARTIST_FORMAT = 'show-tracker-v1-import/artist-decisions'
export const VENUE_FORMAT = 'show-tracker-v1-import/venue-decisions'
export const MEMBER_FORMAT = 'show-tracker-v1-import/member-mappings'

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/
const KINDS = {
  [ARTIST_FORMAT]: ['link_entry', 'keep_unresolved', 'create_manual_identity', 'acknowledge_repeated_name'],
  [VENUE_FORMAT]: ['merge_groups', 'keep_separate'],
  [MEMBER_FORMAT]: ['approve_mapping', 'no_mapping'],
}

// Messages refer to a decision by its position ("decision #2"), never by its id, so that a free-text id cannot leak into output.
function base(manifest, format, { snapshotFingerprint, allowFixture }) {
  const errors = []
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return { errors: ['manifest is not an object'], decisions: [] }
  if (manifest.format !== format) errors.push(`format must be "${format}"`)
  if (manifest.version !== 1) errors.push('version must be 1')
  const fixture = manifest.fixture === true
  if (fixture && !allowFixture) errors.push('a fixture manifest (hypothetical test mapping) is refused outside tests')
  const hasFingerprint = typeof manifest.snapshot_fingerprint === 'string' && manifest.snapshot_fingerprint !== ''
  if (hasFingerprint && manifest.snapshot_fingerprint !== snapshotFingerprint) {
    errors.push('snapshot_fingerprint differs from the snapshot being imported (the manifest was approved against another snapshot)')
  }
  if (!Array.isArray(manifest.decisions)) { errors.push('decisions must be a list'); return { errors, decisions: [] } }
  // A decision is approved against one snapshot. A manifest that approves anything must say which snapshot; an absent
  // fingerprint is not the same as a matching one. Only a hypothetical fixture (never real data) may omit it.
  if (!hasFingerprint && !fixture && manifest.decisions.some((d) => d?.status === 'approved')) {
    errors.push('an approved decision needs the snapshot_fingerprint of the snapshot it was approved against')
  }
  const ids = new Set()
  manifest.decisions.forEach((d, i) => {
    const ref = `decision #${i + 1}`
    if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id) { errors.push(`${ref}: every decision needs an id`); return }
    if (ids.has(d.id)) errors.push(`${ref}: duplicate decision id`)
    ids.add(d.id)
    if (!KINDS[format].includes(d.kind)) errors.push(`${ref}: unknown kind`)
    if (!['approved', 'proposed'].includes(d.status)) errors.push(`${ref}: status must be "approved" or "proposed"`)
    if (d.status === 'approved' && (!d.approved_by || !d.approved_at || Number.isNaN(Date.parse(d.approved_at)))) {
      errors.push(`${ref}: an approved decision names approved_by and a valid approved_at`)
    }
  })
  return { errors, decisions: manifest.decisions.filter((d) => d && typeof d === 'object') }
}

/** @returns {{ ok: boolean, errors: string[], applied: object[], proposed: object[] }} */
export function validateArtistDecisions(manifest, source, ctx = {}) {
  const { errors, decisions } = base(manifest, ARTIST_FORMAT, ctx)
  const shows = new Map(source.shows.map((s) => [s.id, s]))
  const trackedSpotify = new Set(source.artists.map((a) => a.spotify_id).filter(Boolean))
  const seenEntry = new Set()
  const seenAck = new Set()
  decisions.forEach((d, i) => {
    const ref = `decision #${i + 1}`
    if (!isUuid(d.show_id) || !shows.has(d.show_id)) { errors.push(`${ref}: show_id is not a source show`); return }
    const list = Array.isArray(shows.get(d.show_id).show_artists) ? shows.get(d.show_id).show_artists : []
    if (d.kind === 'acknowledge_repeated_name') {
      if (typeof d.billed_name !== 'string') { errors.push(`${ref}: billed_name required`); return }
      // The acknowledgement must name a name that really repeats in that show's lineup.
      const key = billedNameKey(d.billed_name)
      const repeats = list.filter((e) => e && typeof e === 'object' && typeof e.artist === 'string' && billedNameKey(e.artist) === key).length
      if (!key || repeats < 2) errors.push(`${ref}: the show's lineup does not repeat that billed name`)
      if (seenAck.has(`${d.show_id}\n${key}`)) errors.push(`${ref}: that repeated name is already acknowledged`)
      seenAck.add(`${d.show_id}\n${key}`)
      return
    }
    if (!Number.isInteger(d.slot) || d.slot < 0) { errors.push(`${ref}: slot must be a non-negative integer`); return }
    const elem = list[d.slot]
    const billed = elem && typeof elem === 'object' && typeof elem.artist === 'string' ? elem.artist.replace(/^ +| +$/g, '') : null
    if (billed === null) { errors.push(`${ref}: the source show has no lineup entry at that slot`); return }
    if (d.billed_name !== billed) errors.push(`${ref}: billed_name differs from the source entry (the source changed or the decision is stale)`)
    // These decisions resolve an entry that has NO usable Spotify identity. An entry that already carries one is linked by
    // that id alone; replacing it would be a correction that needs its own authorization and decision kind.
    const entrySpotify = typeof elem.spotify_id === 'string' ? elem.spotify_id.replace(/^ +| +$/g, '') : ''
    if (SPOTIFY_ID.test(entrySpotify)) errors.push(`${ref}: the entry already has an exact Spotify identity; this decision kind cannot replace it`)
    const k = `${d.show_id}\n${d.slot}`
    if (seenEntry.has(k)) errors.push(`${ref}: two decisions for one entry`)
    seenEntry.add(k)
    if (d.kind === 'link_entry') {
      if (!SPOTIFY_ID.test(d.spotify_id ?? '')) errors.push(`${ref}: link_entry needs a 22-character spotify_id`)
      else {
        const known = trackedSpotify.has(d.spotify_id) || list.some((e, j) => j !== d.slot && e && typeof e === 'object' && typeof e.spotify_id === 'string' && e.spotify_id.trim() === d.spotify_id) ||
          source.shows.some((s) => Array.isArray(s.show_artists) && s.show_artists.some((e) => e && typeof e === 'object' && typeof e.spotify_id === 'string' && e.spotify_id.trim() === d.spotify_id))
        if (!known) errors.push(`${ref}: link_entry names a Spotify id that no artist or lineup entry in the snapshot carries`)
      }
    }
    if (d.kind === 'create_manual_identity' && (typeof d.artist_name !== 'string' || !d.artist_name.trim())) errors.push(`${ref}: create_manual_identity needs artist_name`)
  })
  return {
    ok: errors.length === 0, errors,
    applied: errors.length ? [] : decisions.filter((d) => d.status === 'approved'),
    proposed: decisions.filter((d) => d.status === 'proposed'),
  }
}

export function validateVenueDecisions(manifest, ctx = {}, source = null) {
  const { errors, decisions } = base(manifest, VENUE_FORMAT, ctx)
  const groups = source ? new Set(source.shows.map((s) => venueGroupKey(s)).filter(Boolean)) : null
  const merged = new Map() // merged-away group -> surviving group
  const survivors = new Set()
  const kept = new Set()
  decisions.forEach((d, i) => {
    const ref = `decision #${i + 1}`
    const named = d.kind === 'merge_groups' ? [...(Array.isArray(d.merge) ? d.merge : []), d.into] : Array.isArray(d.groups) ? d.groups : []
    if (d.kind === 'merge_groups') {
      if (!Array.isArray(d.merge) || d.merge.length === 0 || typeof d.into !== 'string') { errors.push(`${ref}: merge_groups needs merge[] and into`); return }
      if (d.merge.includes(d.into)) errors.push(`${ref}: a group cannot merge into itself`)
      if (new Set(d.merge).size !== d.merge.length) errors.push(`${ref}: a group is listed twice`)
      for (const g of d.merge) {
        if (merged.has(g) && merged.get(g) !== d.into) errors.push(`${ref}: a group is already merged into a different group (conflicting mappings)`)
        merged.set(g, d.into)
      }
      survivors.add(d.into)
    } else if (d.kind === 'keep_separate') {
      if (!Array.isArray(d.groups) || d.groups.length === 0) { errors.push(`${ref}: keep_separate needs groups[]`); return }
      for (const g of d.groups) kept.add(g)
    }
    if (groups) for (const g of named) if (typeof g !== 'string' || !groups.has(g)) { errors.push(`${ref}: a named venue group does not exist in the snapshot`); break }
  })
  // No chains and no cycles: a group that survives one merge cannot itself be merged away, and a kept-separate group is untouched.
  for (const s of survivors) if (merged.has(s)) errors.push('a venue group is both a merge target and merged into another group (chain or cycle)')
  for (const k of kept) if (merged.has(k) || survivors.has(k)) errors.push('a venue group is both kept separate and merged')
  return { ok: errors.length === 0, errors, applied: errors.length ? [] : decisions.filter((d) => d.status === 'approved'), proposed: decisions.filter((d) => d.status === 'proposed') }
}

/**
 * Member mappings are validated and reported, never loaded into the database by the importer: V1 has no Auth users,
 * so an association is created only through the existing email-bound invitation and claim model (DEC-007), approved
 * one identity at a time. This check keeps a mapping from naming an identity the source does not contain.
 */
export function validateMemberMappings(manifest, ownerNames, ctx = {}) {
  const { errors, decisions } = base(manifest, MEMBER_FORMAT, ctx)
  const names = new Set(ownerNames)
  const seen = new Set()
  const hasAddress = (v) => typeof v === 'string' && /@/.test(v)
  decisions.forEach((d, i) => {
    const ref = `decision #${i + 1}`
    if (typeof d.legacy_name !== 'string' || !names.has(d.legacy_name)) { errors.push(`${ref}: legacy_name is not an ownership identifier in the snapshot`); return }
    if (seen.has(d.legacy_name)) errors.push(`${ref}: legacy_name already decided`)
    seen.add(d.legacy_name)
    // A mapping never carries an address, an account id or any other pointer to a person: only a reference resolved later.
    for (const key of Object.keys(d)) {
      if (/mail|user_id|auth|account/i.test(key) && key !== 'invitation_email_ref') errors.push(`${ref}: field "${key}" is not allowed; mappings carry only invitation_email_ref`)
      else if (hasAddress(d[key])) errors.push(`${ref}: a value looks like an email address; use invitation_email_ref`)
    }
    if (d.kind === 'approve_mapping' && (typeof d.invitation_email_ref !== 'string' || !d.invitation_email_ref)) errors.push(`${ref}: approve_mapping needs invitation_email_ref (a reference, never an address in this file)`)
    if (d.kind === 'no_mapping' && 'invitation_email_ref' in d) errors.push(`${ref}: no_mapping carries no invitation reference`)
  })
  const approved = decisions.filter((d) => d.status === 'approved' && d.kind === 'approve_mapping')
  return {
    ok: errors.length === 0, errors,
    approved: errors.length ? [] : approved,
    proposed: decisions.filter((d) => d.status === 'proposed'),
    unresolved: [...names].filter((n) => !seen.has(n)).length,
  }
}

/**
 * Cross-checks the Bundle 2 generated artist reconciliation report (a report, not a decision file) against what this
 * pipeline derives from the same snapshot. Differences mean the report and the importer disagree: stop and review.
 */
export function crossCheckReconciliationReport(report, plan) {
  const problems = []
  const c = report?.counts
  if (!c) return { ok: false, problems: ['the report has no counts block'] }
  const lineup = plan.report.summary.lineup
  const expect = (name, got, want) => { if (got !== want) problems.push(`${name}: importer ${got}, report ${want}`) }
  expect("tracked artists", plan.report.summary.sourceArtists, c.tracked_artists)
  expect('lineup entries with a Spotify id', lineup.linkedBySpotifyId + lineup.unresolvedMalformedSpotifyId, c.lineup_entries_with_spotify_id)
  expect('untracked identities to create', lineup.identitiesCreatedInactive, c.untracked_spotify_identities_to_create_inactive)
  expect('id-less entries', lineup.unresolvedWithoutSpotifyId, c.idless_entries)
  expect('B-91 candidates', plan.report.reviewItems.find((r) => r.rule === 'b91_candidates_pending_owner_review').count, c.b91_candidates)
  if (Array.isArray(report.untracked_spotify_identities)) {
    const mine = new Set(plan.target.artists.filter((a) => a.created_by === null && a.is_active === false && a.spotify_id).map((a) => a.spotify_id))
    const theirs = new Set(report.untracked_spotify_identities.map((x) => x.spotify_id))
    const missing = [...theirs].filter((s) => !mine.has(s)).length
    const extra = [...mine].filter((s) => !theirs.has(s)).length
    if (missing || extra) problems.push(`untracked identity set differs (${missing} only in the report, ${extra} only in the importer)`)
  }
  return { ok: problems.length === 0, problems }
}
