import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/admin'

// Retained elevation (E3, DEC-137): secret badge definitions are not granted to members at all (they would reveal the
// secret badges), so administrators manage them through the secret-key client, created only after requireAdmin().
import { uuidParam, spotifyIdParam } from '@/lib/api-schemas'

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
})

/**
 * GET /api/badges/admin — list all secret badge definitions.
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient()

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .select('*')
    .order('created_at', { ascending: true })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ definitions: data })
}

/**
 * POST /api/badges/admin — create a new secret badge definition.
 * Body: { spotify_id, name, description, image_url? }
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient()

  const body = await request.json()
  const parsed = createBadgeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Missing or invalid fields: spotify_id, name, description' },
      { status: 400 },
    )
  }
  const { spotify_id, name, description, image_url, scope } = parsed.data

  const badgeScope = scope === 'year' ? 'year' : 'lifetime'

  // Auto-generate key from name: "Illenium Award" → "secret_illenium_award"
  const key = `secret_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .insert({ key, spotify_id, name, description, image_url: image_url || null, scope: badgeScope })
    .select()
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'A badge for this artist already exists' },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ definition: data }, { status: 201 })
}

/**
 * PATCH /api/badges/admin — update a secret badge definition.
 * Body: { id, name?, description?, scope? }
 */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient()

  const body = await request.json()
  const parsed = updateBadgeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Missing or invalid field: id' }, { status: 400 })
  }
  const { id, name, description, scope } = parsed.data

  const updates: Record<string, string> = {}
  if (name !== undefined) updates.name = name
  if (description !== undefined) updates.description = description
  if (scope !== undefined) updates.scope = scope

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('secret_badge_definitions')
    .update(updates)
    .eq('id', id)
    .select()
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ definition: data })
}

/**
 * DELETE /api/badges/admin — remove a secret badge definition.
 * Body: { id }
 */
export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const supabase = createSupabaseAdminClient()

  const body = await request.json()
  const parsedId = uuidParam.safeParse(body.id)

  if (!parsedId.success) {
    return NextResponse.json({ error: 'Missing or invalid field: id' }, { status: 400 })
  }
  const id = parsedId.data

  const { error } = await supabase
    .from('secret_badge_definitions')
    .delete()
    .eq('id', id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
