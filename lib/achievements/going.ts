// The people Going to each show, as the achievement rules count them (MAINT-15 part C, decision D3; B-90, DEC-267).
// Pure: the evaluator (lib/badges.ts) reads the rows with the server role and passes them here; nothing here leaves the
// evaluator.
import { LEGACY_PREFIX } from '@/lib/achievements/rules'

export type GoingRow = { id: string; show_id: string; user_id: string | null; name: string | null }
export type LegacyIdentityRow = { id: string; legacy_name: string; user_id: string | null }
export type ShowGoing = { people: Set<string>; unnamed: number }

/** One administrator-approved mapping of an identity to an invitation, and what became of that invitation. */
export type IdentityMappingRow = { legacy_identity_id: string; invitation_id: string }
export type InvitationRow = { id: string; used_by: string | null; revoked_at: string | null }

export interface GoingLinks {
  /** Identity id to the one account an approved, unrevoked mapping resolves it to (see `approvedLinks`). */
  approved?: ReadonlyMap<string, string>
  /**
   * Count every identity as a separate person although it is linked: what was counted before any link was verified. Used
   * only for the counterfactual evaluation that decides whether an award was earned through a double count
   * (`doubleCountedAwards`); never for what a member sees.
   */
  separate?: boolean
}

/**
 * The accounts that identities resolve to through administrator-approved mappings (B-90 requirement 1): the identity is
 * mapped to an invitation that an account used and that was not revoked. Identity and account are one person only
 * through this record or a completed claim, never through names, emails or attendance patterns. An identity mapped to
 * invitations that different accounts used is ambiguous and resolves to nobody, so it stays a distinct person (BV-5).
 */
export function approvedLinks(mappings: readonly IdentityMappingRow[], invitations: readonly InvitationRow[]): Map<string, string> {
  const usable = new Map(invitations.flatMap((invitation) =>
    invitation.used_by && !invitation.revoked_at ? [[invitation.id, invitation.used_by] as const] : []))
  const accounts = new Map<string, Set<string>>()
  for (const mapping of mappings) {
    const account = usable.get(mapping.invitation_id)
    if (!account) continue
    const found = accounts.get(mapping.legacy_identity_id) ?? new Set<string>()
    found.add(account)
    accounts.set(mapping.legacy_identity_id, found)
  }
  return new Map([...accounts].flatMap(([identity, found]) => (found.size === 1 ? [[identity, [...found][0]] as const] : [])))
}

/**
 * A member's RSVP counts as the account. An RSVP without an account counts through the pinned identity mapping
 * (public.legacy_identities, matched on the exact stored legacy name, as the claim itself is): the claiming account
 * once claimed, otherwise the account an approved mapping resolves to, otherwise the identity. So a person is counted
 * once whatever the order of approval, claim and sign-in, and the result does not depend on who has signed in yet. An
 * RSVP with neither counts only at its own show (`unnamed`). Display names are never compared with each other, and the
 * mapping is never returned beyond these opaque keys.
 */
export function goingPeople(
  rows: readonly GoingRow[], identities: readonly LegacyIdentityRow[], links: GoingLinks = {},
): Map<string, ShowGoing> {
  const byName = new Map(identities.map((identity) => [identity.legacy_name, identity]))
  const result = new Map<string, ShowGoing>()
  for (const row of rows) {
    const entry = result.get(row.show_id) ?? { people: new Set<string>(), unnamed: 0 }
    result.set(row.show_id, entry)
    if (row.user_id) {
      entry.people.add(row.user_id)
      continue
    }
    const identity = row.name ? byName.get(row.name) : undefined
    if (!identity) {
      entry.unnamed++
      continue
    }
    const account = links.separate ? null : identity.user_id ?? links.approved?.get(identity.id) ?? null
    entry.people.add(account ?? `${LEGACY_PREFIX}${identity.id}`)
  }
  return result
}
