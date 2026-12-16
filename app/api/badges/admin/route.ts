import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/admin'
import { uuidParam, spotifyIdParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'
import { countSecretAwards, readSecretAwardRows } from '@/lib/secret-badge-awards'

// Retained elevation (E3, DEC-137): secret badge definitions are not granted to members at all (they would reveal the
// secret badges), so administrators manage them through the secret-key client, created only after requireAdmin(). The
// client names the administrator in the x-audit-actor header, so the audit log attributes every change to them.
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
  image_url: z.string().trim().url().max(2000).optional().nullable(),
  scope: z.enum(['lifetime', 'year']).optional(),
})

const updateBadgeSchema = z.object({
  id: uuidParam,
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().min(1).max(300).optional(),
  scope: z.enum(['lifetime', 'year']).optional(),
  archived: z.boolean().optional(),
})

const DEFINITION_COLUMNS = 'id, key, spotify_id, name, description, image_url, scope, created_at, archived_at, first_awarded_at, revoked_at, revoked_reason'

interface DefinitionRow {
  id: string
  key: string
  spotify_id: string
  name: string
  description: string
  image_url: string | null
  scope: 'lifetime' | 'year'
  created_at: string
  archived_at: string | null
  first_awarded_at: string | null
  revoked_at: string | null
  revoked_reason: string | null
}

/** The administrator's view: `locked` once the badge has ever been awarded (artist and unlock type fixed). */
const present = ({ first_awarded_at, ...row }: DefinitionRow) => ({ ...row, locked: first_awarded_at !== null })

/** "Example Artist Award" → "secret_example_artist_award". */
const secretKeyFor = (name: string) => `secret_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`

/** Lifecycle refusals from the database trigger, in words an administrator can act on. */
function lifecycleError(error: { code?: string; message?: string }) {
  switch (error.message) {
    case 'secret_key_collision':
    case 'secret_key_reserved':
      return NextResponse.json({ error: 'That name is taken by another secret badge, now or in the past. Choose a different name.' }, { status: 409 })
    case 'secret_badge_locked':
      return NextResponse.json({ error: 'Artist and unlock type are locked because members have earned this badge.' }, { status: 409 })
    case 'secret_badge_awarded':
      return NextResponse.json({ error: 'Members have earned this badge, so it cannot be deleted. Archive it instead.' }, { status: 409 })
    case 'secret_badge_revoked':
      return NextResponse.json({ error: 'This badge was revoked, so it stays archived and cannot be restored. Use Reactivate badge instead.' }, { status: 409 })
  }
  if (error.code === '23505') {
    return NextResponse.json({ error: 'A badge for this artist already exists' }, { status: 409 })
  }
  return null
}

/**
 * GET /api/badges/admin — list all secret badge definitions, active, archived and revoked, with how many awards and
 * members each has (`counts: false` when the awards could not be read; the catalog then shows no counts).
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .select(DEFINITION_COLUMNS)
    .order('created_at', { ascending: true })
    .overrideTypes<DefinitionRow[], { merge: false }>()

  if (error) {
    logStatisticsError('secret badge definitions', error)
    return NextResponse.json({ error: 'Could not load secret badges' }, { status: 500 })
  }

  const awards = await readSecretAwardRows(supabase, data.map((row) => row.key))
  if (!awards) logStatisticsError('secret badge award counts', { message: 'award rows unavailable' })
  const counts = awards ? countSecretAwards(data.map((row) => row.key), awards) : null
  return NextResponse.json({
    definitions: data.map((row) => ({ ...present(row), ...(counts ? counts.get(row.key) : {}) })),
    counts: counts !== null,
  })
}

/**
 * POST /api/badges/admin — create a new secret badge definition.
 * Body: { spotify_id, name, description, image_url?, scope? }
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const body = await request.json().catch(() => null)
  const parsed = createBadgeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Missing or invalid fields: spotify_id, name, description' },
      { status: 400 },
    )
  }
  const { spotify_id, name, description, image_url, scope } = parsed.data

  const key = secretKeyFor(name)
  if (key === 'secret_' || key.startsWith('secret_merch_')) {
    return NextResponse.json(
      { error: 'Choose a name with letters or numbers that does not start with "merch".' },
      { status: 400 },
    )
  }

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .insert({ key, spotify_id, name, description, image_url: image_url || null, scope: scope === 'year' ? 'year' : 'lifetime' })
    .select(DEFINITION_COLUMNS)
    .single()
    .overrideTypes<DefinitionRow, { merge: false }>()

  if (error) {
    // An artist (or a name) that already has a definition: name it, so a revoked badge is reactivated, not duplicated.
    if (error.code === '23505' && !error.message.startsWith('secret_')) {
      const { data: existing } = await supabase.from('secret_badge_definitions').select('id, name, archived_at, revoked_at')
        .or(`spotify_id.eq.${spotify_id},key.eq.${key}`).limit(1).maybeSingle()
        .overrideTypes<{ id: string; name: string; archived_at: string | null; revoked_at: string | null } | null, { merge: false }>()
      if (existing) {
        const revoked = existing.revoked_at !== null
        return NextResponse.json({
          error: revoked
            ? `A badge for this artist, “${existing.name}”, was revoked. Reactivate it instead of creating another.`
            : `A badge named “${existing.name}” already exists for this artist or name.`,
          existing: { id: existing.id, name: existing.name, revoked },
        }, { status: 409 })
      }
    }
    const refused = lifecycleError(error)
    if (refused) return refused
    logStatisticsError('create secret badge', error)
    return NextResponse.json({ error: 'Could not create the badge' }, { status: 500 })
  }

  return NextResponse.json({ definition: present(data) }, { status: 201 })
}

/**
 * PATCH /api/badges/admin — update a secret badge definition, or archive and restore it.
 * Body: { id, name?, description?, scope?, archived? }
 */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const body = await request.json().catch(() => null)
  const parsed = updateBadgeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Missing or invalid field: id' }, { status: 400 })
  }
  const { id, name, description, scope, archived } = parsed.data

  const updates: Record<string, string | null> = {}
  if (name !== undefined) updates.name = name
  if (description !== undefined) updates.description = description
  if (scope !== undefined) updates.scope = scope
  if (archived !== undefined) updates.archived_at = archived ? new Date().toISOString() : null

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  // Unchanged fields are left out, so saving the form of an awarded badge with its own unlock type is not a change.
  const { data: current, error: readError } = await supabase
    .from('secret_badge_definitions').select(DEFINITION_COLUMNS).eq('id', id).maybeSingle()
    .overrideTypes<DefinitionRow | null, { merge: false }>()
  if (readError) {
    logStatisticsError('read secret badge', readError)
    return NextResponse.json({ error: 'Could not update the badge' }, { status: 500 })
  }
  if (!current) return NextResponse.json({ error: 'Badge not found' }, { status: 404 })
  if (updates.scope === current.scope) delete updates.scope
  if (archived !== undefined && archived === (current.archived_at !== null)) delete updates.archived_at
  if (Object.keys(updates).length === 0) return NextResponse.json({ definition: present(current) })

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .update(updates)
    .eq('id', id)
    .select(DEFINITION_COLUMNS)
    .single()
    .overrideTypes<DefinitionRow, { merge: false }>()

  if (error) {
    const refused = lifecycleError(error)
    if (refused) return refused
    logStatisticsError('update secret badge', error)
    return NextResponse.json({ error: 'Could not update the badge' }, { status: 500 })
  }

  return NextResponse.json({ definition: present(data) })
}

/**
 * DELETE /api/badges/admin — remove a secret badge definition that was never awarded.
 * Body: { id }
 */
export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const body = await request.json().catch(() => null)
  const parsedId = uuidParam.safeParse(body?.id)

  if (!parsedId.success) {
    return NextResponse.json({ error: 'Missing or invalid field: id' }, { status: 400 })
  }

  const { error } = await supabase
    .from('secret_badge_definitions')
    .delete()
    .eq('id', parsedId.data)

  if (error) {
    const refused = lifecycleError(error)
    if (refused) return refused
    logStatisticsError('delete secret badge', error)
    return NextResponse.json({ error: 'Could not delete the badge' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
