// Private correction and approval manifests (DATABASE section 5.4 item 4).
//
// A manifest is JSON kept OUTSIDE Git. It is keyed on durable source facts (a source show id, a slot, the exact billed
// name), never on a V2 development id, and it carries provenance. A decision is applied only when its status is
// "approved" and it names who approved it and when; "proposed" decisions are validated and reported, never applied.
// A manifest marked "fixture": true is a hypothetical test mapping and is refused unless the caller says it is a test.
import { isUuid } from './ids.mjs'

export const ARTIST_FORMAT = 'show-tracker-v1-import/artist-decisions'
export const VENUE_FORMAT = 'show-tracker-v1-import/venue-decisions'
export const MEMBER_FORMAT = 'show-tracker-v1-import/member-mappings'

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/
const KINDS = {
  [ARTIST_FORMAT]: ['link_entry', 'keep_unresolved', 'create_manual_identity', 'acknowledge_repeated_name'],
  [VENUE_FORMAT]: ['merge_groups', 'keep_separate'],
  [MEMBER_FORMAT]: ['approve_mapping', 'no_mapping'],
}

function base(manifest, format, { snapshotFingerprint, allowFixture }) {
  const errors = []
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return { errors: ['manifest is not an object'], decisions: [] }
  if (manifest.format !== format) errors.push(`format must be "${format}"`)
  if (manifest.version !== 1) errors.push('version must be 1')
  if (manifest.fixture === true && !allowFixture) errors.push('a fixture manifest (hypothetical test mapping) is refused outside tests')
  if (manifest.snapshot_fingerprint && snapshotFingerprint && manifest.snapshot_fingerprint !== snapshotFingerprint) {
    errors.push('snapshot_fingerprint differs from the snapshot being imported (the manifest was approved against another snapshot)')
  }
  if (!Array.isArray(manifest.decisions)) { errors.push('decisions must be a list'); return { errors, decisions: [] } }
  const ids = new Set()
  for (const d of manifest.decisions) {
    if (!d || typeof d.id !== 'string' || !d.id) { errors.push('every decision needs an id'); continue }
    if (ids.has(d.id)) errors.push(`duplicate decision id ${d.id}`)
    ids.add(d.id)
    if (!KINDS[format].includes(d.kind)) errors.push(`${d.id}: unknown kind`)
    if (!['approved', 'proposed'].includes(d.status)) errors.push(`${d.id}: status must be "approved" or "proposed"`)
    if (d.status === 'approved' && (!d.approved_by || !d.approved_at || Number.isNaN(Date.parse(d.approved_at)))) {
      errors.push(`${d.id}: an approved decision names approved_by and a valid approved_at`)
    }
  }
  return { errors, decisions: manifest.decisions }
}

/** @returns {{ ok: boolean, errors: string[], applied: object[], proposed: object[] }} */
export function validateArtistDecisions(manifest, source, ctx = {}) {
  const { errors, decisions } = base(manifest, ARTIST_FORMAT, ctx)
  const shows = new Map(source.shows.map((s) => [s.id, s]))
  const seenEntry = new Set()
  for (const d of decisions) {
    if (!d?.id) continue
    if (!isUuid(d.show_id) || !shows.has(d.show_id)) { errors.push(`${d.id}: show_id is not a source show`); continue }
    if (d.kind === 'acknowledge_repeated_name') { if (typeof d.billed_name !== 'string') errors.push(`${d.id}: billed_name required`); continue }
    if (!Number.isInteger(d.slot) || d.slot < 0) { errors.push(`${d.id}: slot must be a non-negative integer`); continue }
    const elem = (Array.isArray(shows.get(d.show_id).show_artists) ? shows.get(d.show_id).show_artists : [])[d.slot]
    const billed = elem && typeof elem === 'object' && typeof elem.artist === 'string' ? elem.artist.replace(/^ +| +$/g, '') : null
    if (billed === null) { errors.push(`${d.id}: the source show has no lineup entry at that slot`); continue }
    if (d.billed_name !== billed) errors.push(`${d.id}: billed_name differs from the source entry (the source changed or the decision is stale)`)
    const k = `${d.show_id}\n${d.slot}`
    if (seenEntry.has(k)) errors.push(`${d.id}: two decisions for one entry`)
    seenEntry.add(k)
    if (d.kind === 'link_entry' && !SPOTIFY_ID.test(d.spotify_id ?? '')) errors.push(`${d.id}: link_entry needs a 22-character spotify_id`)
    if (d.kind === 'create_manual_identity' && (typeof d.artist_name !== 'string' || !d.artist_name.trim())) errors.push(`${d.id}: create_manual_identity needs artist_name`)
  }
  return {
    ok: errors.length === 0, errors,
    applied: errors.length ? [] : decisions.filter((d) => d.status === 'approved'),
    proposed: decisions.filter((d) => d.status === 'proposed'),
  }
}

export function validateVenueDecisions(manifest, ctx = {}) {
  const { errors, decisions } = base(manifest, VENUE_FORMAT, ctx)
  for (const d of decisions) {
    if (d?.kind === 'merge_groups') {
      if (!Array.isArray(d.merge) || d.merge.length === 0 || typeof d.into !== 'string') errors.push(`${d.id}: merge_groups needs merge[] and into`)
      else if (d.merge.includes(d.into)) errors.push(`${d.id}: a group cannot merge into itself`)
    }
  }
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
  for (const d of decisions) {
    if (!d?.id) continue
    if (typeof d.legacy_name !== 'string' || !names.has(d.legacy_name)) { errors.push(`${d.id}: legacy_name is not an ownership identifier in the snapshot`); continue }
    if (seen.has(d.legacy_name)) errors.push(`${d.id}: legacy_name already decided`)
    seen.add(d.legacy_name)
    if (d.kind === 'approve_mapping') {
      if (typeof d.invitation_email_ref !== 'string' || !d.invitation_email_ref) errors.push(`${d.id}: approve_mapping needs invitation_email_ref (a reference, never an address in this file)`)
      if ('email' in d) errors.push(`${d.id}: do not put an email address in the manifest; use invitation_email_ref`)
    }
  }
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
