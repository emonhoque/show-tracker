import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { AUDIENCES, AVAILABLE_FEATURES, STUDIO_PARTS, type FeatureAdmin } from '@/lib/feature-access'
import { PREVIEW_COOKIES, wantedPreviews, type PreviewFeature } from '@/lib/feature-access.server'
import { readFeatures } from '@/lib/feature-admin.server'
import { PERMISSIONS } from '@/lib/permissions'
import { matchesSearch } from '@/lib/search'

// Access Management (V2.3.6, FT-0407 and FT-0408): who has which feature, and who may administer what. Full administrators only: asked here and again
// by every database function, on the administrator's own session. "Preview for me" is a cookie of this browser.
export const dynamic = 'force-dynamic'

export interface AccessPerson { id: string; name: string; username: string | null; avatar_url: string | null; active: boolean }
export interface PersonWithPermissions extends AccessPerson { permissions: { permission: string; given_at: string; given_by: string | null }[] }
export interface AccessStatus {
  members: number
  features: FeatureAdmin[]
  previews: PreviewFeature[]
  /** The permissions whose area asks for them. */
  grantable: string[]
  administrators: AccessPerson[]
  people: PersonWithPermissions[]
}

const PEOPLE_FOUND = 8

export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const find = request.nextUrl.searchParams.get('find')
    if (find !== null) return adminReply({ people: await search(session.supabase, find.slice(0, 80)) })
    const one = request.nextUrl.searchParams.get('member')
    if (one !== null) {
      const id = z.uuid().safeParse(one)
      if (!id.success) return adminReply({ error: 'This member could not be found.' }, 404)
      const { data, error } = await session.supabase.from('profiles').select('id, display_name, username, avatar_url').eq('id', id.data).maybeSingle()
      if (error) throw error
      return data ? adminReply({ person: personOf(data as ProfileRow) }) : adminReply({ error: 'This member could not be found.' }, 404)
    }
    const [features, overview, previews] = await Promise.all([readFeatures(session.supabase), session.supabase.rpc('admin_access_overview'), wantedPreviews()])
    if (overview.error || !overview.data) throw overview.error ?? new Error('No answer about the permissions')
    const { grantable, administrators, people } = overview.data as Pick<AccessStatus, 'grantable' | 'administrators' | 'people'>
    const withPicture = <T extends AccessPerson>(person: T): T => ({ ...person, avatar_url: trustedAvatarUrl(person.avatar_url) })
    return adminReply({ ...features, previews, grantable, administrators: administrators.map(withPicture), people: people.map(withPicture) } satisfies AccessStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/access:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read who has access.' }, 500)
  }
}

interface ProfileRow { id: string; display_name: string; username: string | null; avatar_url: string | null }
const personOf = (row: ProfileRow): AccessPerson => ({ id: row.id, name: row.display_name, username: row.username, avatar_url: trustedAvatarUrl(row.avatar_url), active: true })

/** Members by name or username. A group of friends has few of them, so they are read and compared here, like everywhere in the app with its folding. */
async function search(db: Extract<Awaited<ReturnType<typeof adminSession>>, { ok: true }>['supabase'], text: string): Promise<AccessPerson[]> {
  const { data, error } = await db.from('profiles').select('id, display_name, username, avatar_url').order('display_name').limit(1000)
  if (error) throw error
  return (data as ProfileRow[])
    .filter((row) => matchesSearch([row.display_name, row.username], text))
    .slice(0, PEOPLE_FOUND)
    .map(personOf)
}

const feature = z.enum(AVAILABLE_FEATURES)
const permissions = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length)
const patchSchema = z.discriminatedUnion('change', [
  z.strictObject({ change: z.literal('audience'), feature, audience: z.enum(AUDIENCES), expected: z.enum(AUDIENCES) }),
  z.strictObject({ change: z.literal('member'), feature, member: z.uuid(), given: z.boolean() }),
  z.strictObject({ change: z.literal('check'), feature, code: z.string().min(1).max(20), passed: z.boolean(), note: z.string().trim().min(3).max(300) }),
  z.strictObject({ change: z.literal('preview'), feature: z.enum(Object.keys(PREVIEW_COOKIES) as [PreviewFeature, ...PreviewFeature[]]), on: z.boolean() }),
  z.strictObject({ change: z.literal('permissions'), member: z.uuid(), permissions, expected: permissions }),
])

/** Refusals of the database whose sentence is written for the person who reads it here. */
const SAID = new Set(['22023', '23503', '55000', 'P0002'])

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'This change could not be understood. Reload the page and try again.' }, 400)
    const asked = body.data
    if (asked.change === 'preview') {
      const store = await cookies()
      // A part of Studio is seen inside it, so its preview brings Studio's along.
      const names = asked.on && STUDIO_PARTS.some((part) => part === asked.feature) ? [PREVIEW_COOKIES[asked.feature], PREVIEW_COOKIES.studio] : [PREVIEW_COOKIES[asked.feature]]
      for (const name of names) {
        if (asked.on) store.set(name, '1', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 90 })
        else store.delete(name)
      }
      return adminReply({ status: 'updated' })
    }
    const db = session.supabase
    const { data, error } = asked.change === 'audience' ? await db.rpc('set_feature_audience', { p_feature: asked.feature, p_audience: asked.audience, p_expected: asked.expected })
      : asked.change === 'member' ? await db.rpc('set_feature_member', { p_feature: asked.feature, p_member: asked.member, p_given: asked.given })
        : asked.change === 'check' ? await db.rpc('record_feature_requirement', { p_feature: asked.feature, p_code: asked.code, p_passed: asked.passed, p_note: asked.note })
          : await db.rpc('set_admin_permissions', { p_member: asked.member, p_permissions: asked.permissions, p_expected: asked.expected })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only full administrators can change this.' }, 403)
      if (error.code === 'PT409' || error.hint === 'stale') return adminReply({ error: 'Somebody changed this a moment ago. Look at it again.', stale: true }, 409)
      if (SAID.has(error.code)) return adminReply({ error: error.message }, error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : 409)
      throw error
    }
    return adminReply({ status: (data as { status: string }).status })
  } catch (error) {
    console.error('Error in PATCH /api/admin/access:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}
