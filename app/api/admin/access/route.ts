import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { reportAdminAlert } from '@/lib/admin-alerts/index.server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { afterAnswer } from '@/lib/after-answer'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { AUDIENCES, AVAILABLE_FEATURES, type AvailableFeature } from '@/lib/feature-access'
import type { FeatureAdmin } from '@/lib/feature-admin'
import { readFeatures } from '@/lib/feature-admin.server'
import { PERMISSIONS } from '@/lib/permissions'
import { matchesSearch } from '@/lib/search'

// Access Management (V2.3.6, FT-0407 and FT-0408): who has which feature, and who may administer what. Full administrators only: asked here and again
// by every database function, on the administrator's own session. "Preview for me" is kept with their account and saved with everything else.
export const dynamic = 'force-dynamic'

export interface AccessPerson { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean }
export interface PersonWithPermissions extends AccessPerson { permissions: { permission: string; given_at: string; given_by: string | null }[] }
export interface AccessStatus {
  members: number
  /** Every account, suspended ones too: what the list of people counts. */
  accounts: number
  /** The state of all features; saving names it, so nobody's change is overwritten unseen. */
  revision: string
  features: FeatureAdmin[]
  /** What this administrator previews, on all their devices. */
  previews: AvailableFeature[]
  /** The permissions whose area asks for them. */
  grantable: string[]
  administrators: AccessPerson[]
  people: PersonWithPermissions[]
}

/** One page of a list of members. */
const PAGE = 25
export interface PeoplePage { people: AccessPerson[]; total: number }

export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const find = request.nextUrl.searchParams.get('find')
    if (find !== null) {
      const offset = z.coerce.number().int().min(0).max(1_000_000).catch(0).parse(request.nextUrl.searchParams.get('offset') ?? 0)
      return adminReply(await search(session.supabase, find.trim().slice(0, 80), offset) satisfies PeoplePage)
    }
    const one = request.nextUrl.searchParams.get('member')
    if (one !== null) {
      const id = z.uuid().safeParse(one)
      if (!id.success) return adminReply({ error: 'This member could not be found.' }, 404)
      const { data, error } = await session.supabase.from('profiles').select('id, display_name, username, avatar_url').eq('id', id.data).maybeSingle()
      if (error) throw error
      return data ? adminReply({ person: personOf(data as ProfileRow, await suspendedMembers(session.supabase)) }) : adminReply({ error: 'This member could not be found.' }, 404)
    }
    const [features, overview, accounts] = await Promise.all([
      readFeatures(session.supabase), session.supabase.rpc('admin_access_overview'), session.supabase.from('profiles').select('id', { count: 'exact', head: true }),
    ])
    if (overview.error || !overview.data) throw overview.error ?? new Error('No answer about the permissions')
    if (accounts.error) throw accounts.error
    const { grantable, administrators, people } = overview.data as Pick<AccessStatus, 'grantable' | 'administrators' | 'people'>
    const withPicture = <T extends AccessPerson>(person: T): T => ({ ...person, avatar_url: trustedAvatarUrl(person.avatar_url) })
    return adminReply({ ...features, accounts: accounts.count ?? 0, grantable, administrators: administrators.map(withPicture), people: people.map(withPicture) } satisfies AccessStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/access:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Access could not be loaded. Try again.' }, 500)
  }
}

interface ProfileRow { id: string; display_name: string; username: string | null; avatar_url: string | null }
type Session = Extract<Awaited<ReturnType<typeof adminSession>>, { ok: true }>['supabase']
/** Who is suspended, from the function that only full administrators may call. A database before MIG-170 does not name them yet. */
async function suspendedMembers(db: Session): Promise<ReadonlySet<string>> {
  const { data, error } = await db.rpc('admin_access_overview')
  if (error) throw error
  return new Set((data as { suspended?: string[] } | null)?.suspended ?? [])
}
const personOf = (row: ProfileRow, suspended: ReadonlySet<string>): AccessPerson => ({ id: row.id, name: row.display_name, username: row.username, avatar_url: trustedAvatarUrl(row.avatar_url), active: !suspended.has(row.id) })

/**
 * One page of the members, by name. Without a text the database counts and cuts. With one, names and usernames are compared here with the folding of the
 * whole app ("Zoe" finds "Zoë"), over all accounts, however many reads that takes.
 */
async function search(db: Session, text: string, offset: number): Promise<PeoplePage> {
  const rows = (from: number, size: number) => db.from('profiles').select('id, display_name, username, avatar_url', { count: 'exact' }).order('display_name').order('id').range(from, from + size - 1)
  if (!text) {
    const [{ data, error, count }, suspended] = await Promise.all([rows(offset, PAGE), suspendedMembers(db)])
    if (error) throw error
    return { people: (data as ProfileRow[]).map((row) => personOf(row, suspended)), total: count ?? 0 }
  }
  const suspended = await suspendedMembers(db), found: ProfileRow[] = []
  for (let from = 0, all = 1; from < all;) {
    const { data, error, count } = await rows(from, 1000)
    if (error) throw error
    found.push(...(data as ProfileRow[]).filter((row) => matchesSearch([row.display_name, row.username], text)))
    if (!data.length) break
    from += data.length
    all = count ?? 0
  }
  return { people: found.slice(offset, offset + PAGE).map((row) => personOf(row, suspended)), total: found.length }
}

const feature = z.enum(AVAILABLE_FEATURES)
const permissions = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length)
const patchSchema = z.discriminatedUnion('change', [
  // Everything an administrator confirmed at once: the database takes all of it or nothing. "preview" is about the caller alone.
  z.strictObject({
    change: z.literal('features'), revision: z.string().min(1).max(64),
    changes: z.array(z.strictObject({ feature, audience: z.enum(AUDIENCES).optional(), add: z.array(z.uuid()).max(500).optional(), remove: z.array(z.uuid()).max(500).optional(), preview: z.boolean().optional() }))
      .min(1).max(AVAILABLE_FEATURES.length),
  }),
  z.strictObject({ change: z.literal('permissions'), member: z.uuid(), permissions, expected: permissions }),
])

/** Refusals of the database whose sentence is written for the person who reads it here, and the two that are said in other words. */
const SAID = new Set(['22023', '23503', '55000', 'P0002'])
const HINTS: Record<string, string> = { inactive: 'Suspended members cannot be selected. Remove them and try again.', empty: 'Select at least one member, or turn the feature off.' }

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'This change could not be read. Reload the page and try again.' }, 400)
    if (!await pageNames(session.userId)) return adminReply({ error: PAGE_NOT_NAMED }, 409)
    const asked = body.data
    const db = session.supabase
    const { data, error } = asked.change === 'features'
      ? await db.rpc('apply_feature_changes', { p_revision: asked.revision, p_changes: asked.changes })
      : await db.rpc('set_admin_permissions', { p_member: asked.member, p_permissions: asked.permissions, p_expected: asked.expected })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only full administrators can change this.' }, 403)
      if (error.code === 'PT409' || error.hint === 'stale') return adminReply({ error: 'Someone else changed this. Review the latest version and try again.', stale: true }, 409)
      if (SAID.has(error.code)) return adminReply({ error: HINTS[error.hint] ?? error.message }, error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : 409)
      throw error
    }
    const { status } = data as { status: string }
    // Only what somebody may administer. Who and what is in the Audit Log.
    if (asked.change === 'permissions' && status === 'updated') afterAnswer('Administrator alert', () => reportAdminAlert({ category: 'administrator_access', subject: 'permissions', facts: {}, event: randomUUID() }))
    return adminReply({ status })
  } catch (error) {
    console.error('Error in PATCH /api/admin/access:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}
