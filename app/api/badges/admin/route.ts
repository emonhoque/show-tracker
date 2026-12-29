import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { uuidParam, spotifyIdParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'

// Secret badges (V2.3.6, MIG-157): for full administrators and whoever holds badges.manage, on their own session. The definitions are not granted to
// members at all, since they would reveal the secret badges; the functions called here ask for the permission themselves and the audit log names who acted
// and by which permission. Until 2.3.5 this used the secret-key client (DR-475).
//
// Lifecycle (MAINT-12 §11.1, enforced by MIG-040 triggers; the checks here only give clearer messages):
//   create   any artist; the key comes from the name and may not start with secret_merch_, collide with another
//            definition's merch twin, or reuse a key that members already hold
//   edit     name and description always; artist and unlock type only until the badge is first awarded (then locked
//            for good, even if every award is later revoked)
//   archive  always: no new awards, earned ones stay; restore resumes awards
//   delete   only a badge that was never awarded
//   revoke   MAINT-19F (MIG-048, its own route): every award removed, archived; Restore is then refused
//   reactivate  MIG-049 (its own route): a revoked badge becomes an ordinary active badge; no award is restored, the
//            evaluation awards it again. Creating a badge for an artist whose badge was revoked is answered with that
//            badge, so the administrator reactivates it instead of making a second definition.

const createBadgeSchema = z.object({
  spotify_id: spotifyIdParam,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(300),
  image_url: z.string().trim().url().max(1000).optional().nullable(),
  scope: z.enum(['lifetime', 'year']).optional(),
})

const updateBadgeSchema = z.object({
  id: uuidParam,
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().min(1).max(300).optional(),
  scope: z.enum(['lifetime', 'year']).optional(),
  archived: z.boolean().optional(),
})

type DatabaseError = { code?: string; message?: string; hint?: string | null }

/** What the database refused, in words an administrator can act on; `what` and `sentence` are for everything that is not a refusal. */
function refusal(error: DatabaseError, what: string, sentence: string) {
  switch (error.message) {
    case 'secret_key_collision':
    case 'secret_key_reserved':
      return adminReply({ error: 'That name is taken by another secret badge, now or in the past. Choose a different name.' }, 409)
    case 'secret_badge_locked':
      return adminReply({ error: 'Artist and unlock type are locked because members have earned this badge.' }, 409)
    case 'secret_badge_awarded':
      return adminReply({ error: 'Members have earned this badge, so it cannot be deleted. Archive it instead.' }, 409)
    case 'secret_badge_revoked':
      return adminReply({ error: 'This badge was revoked, so it stays archived and cannot be restored. Use Reactivate badge instead.' }, 409)
  }
  if (error.code === '23505') return adminReply({ error: 'A badge for this artist already exists' }, 409)
  if (error.code === '42501') return adminReply({ error: 'You no longer have the permission for this.' }, 403)
  if (error.code === 'P0002') return adminReply({ error: 'Badge not found' }, 404)
  if (error.code === '22023' && error.hint) {
    return adminReply({ error: error.hint === 'picture' ? 'The picture must be the artist’s from Spotify, or none.' : error.message }, 400)
  }
  logStatisticsError(what, error)
  return adminReply({ error: sentence }, 500)
}

/** GET /api/badges/admin: every secret badge, active, archived and revoked, with how many awards and members each has. */
export async function GET() {
  const allowed = await permissionSession('badges.manage')
  if (!allowed.ok) return allowed.response
  const { data, error } = await allowed.supabase.rpc('admin_secret_badges')
  if (error) return refusal(error, 'secret badge definitions', 'Could not load secret badges')
  return adminReply({ definitions: data ?? [], counts: true })
}

/** POST /api/badges/admin: a new secret badge. Body: { spotify_id, name, description, image_url?, scope? } */
export async function POST(request: NextRequest) {
  const allowed = await permissionSession('badges.manage')
  if (!allowed.ok) return allowed.response
  const parsed = createBadgeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return adminReply({ error: 'Missing or invalid fields: spotify_id, name, description' }, 400)
  const { spotify_id, name, description, image_url, scope } = parsed.data
  const { data, error } = await allowed.supabase.rpc('create_secret_badge', {
    p_spotify_id: spotify_id, p_name: name, p_description: description, p_image_url: image_url || null, p_scope: scope ?? 'lifetime',
  })
  if (error) return refusal(error, 'create secret badge', 'Could not create the badge')
  const answer = data as { status: 'created'; definition: unknown } | { status: 'exists'; existing: { id: string; name: string; revoked: boolean } }
  // An artist (or a name) that already has a badge: name it, so that a revoked one is reactivated, not duplicated.
  if (answer.status === 'exists') {
    return adminReply({
      error: answer.existing.revoked
        ? `A badge for this artist, “${answer.existing.name}”, was revoked. Reactivate it instead of creating another.`
        : `A badge named “${answer.existing.name}” already exists for this artist or name.`,
      existing: answer.existing,
    }, 409)
  }
  return adminReply({ definition: answer.definition }, 201)
}

/** PATCH /api/badges/admin: change a secret badge, or archive and restore it. Body: { id, name?, description?, scope?, archived? } */
export async function PATCH(request: NextRequest) {
  const allowed = await permissionSession('badges.manage')
  if (!allowed.ok) return allowed.response
  const parsed = updateBadgeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return adminReply({ error: 'Missing or invalid field: id' }, 400)
  const { id, name, description, scope, archived } = parsed.data
  if ([name, description, scope, archived].every((value) => value === undefined)) return adminReply({ error: 'No fields to update' }, 400)
  const { data, error } = await allowed.supabase.rpc('change_secret_badge', {
    p_id: id, p_name: name ?? null, p_description: description ?? null, p_scope: scope ?? null, p_archived: archived ?? null,
  })
  if (error) return refusal(error, 'update secret badge', 'Could not update the badge')
  return adminReply({ definition: data })
}

/** DELETE /api/badges/admin: remove a secret badge that was never awarded. Body: { id } */
export async function DELETE(request: NextRequest) {
  const allowed = await permissionSession('badges.manage')
  if (!allowed.ok) return allowed.response
  const parsedId = uuidParam.safeParse((await request.json().catch(() => null))?.id)
  if (!parsedId.success) return adminReply({ error: 'Missing or invalid field: id' }, 400)
  const { error } = await allowed.supabase.rpc('delete_secret_badge', { p_id: parsedId.data })
  if (error) return refusal(error, 'delete secret badge', 'Could not delete the badge')
  return adminReply({ success: true })
}
