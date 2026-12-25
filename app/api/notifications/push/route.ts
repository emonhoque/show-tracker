import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { readVapidConfig } from '@/lib/notifications/push.server'
import { isAllowedPushEndpoint } from '@/lib/notifications/push-endpoint'
import { signInNotChecked } from '@/lib/auth/refusal'

// Web Push devices (FT-0227): the member's own. GET says whether push is available here (VAPID configured) with the public
// application server key the browser subscribes with, and lists the member's devices (never an endpoint or key: the table
// grants no API role those columns, only a digest of the endpoint so a browser can recognise itself). POST registers this
// browser's subscription for the signed-in member; DELETE removes one device. The server only ever sends to an address on a
// known push service (lib/notifications/push-endpoint.ts). Opt-in only: nothing here subscribes anyone.

const noStore = { 'Cache-Control': 'private, no-store' }
const base64url = (min: number, max: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}$`))

const registerSchema = z.strictObject({
  endpoint: z.string().max(2048).refine(isAllowedPushEndpoint, 'This browser\'s push service is not supported.'),
  keys: z.strictObject({ p256dh: base64url(60, 100), auth: base64url(16, 50) }),
  label: z.string().trim().max(80).optional(),
})
const removeSchema = z.union([z.strictObject({ id: z.uuid() }), z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/) })])

export async function GET() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const config = isDemoMode() ? null : readVapidConfig()
  if (isDemoMode()) return NextResponse.json({ configured: false, publicKey: null, devices: [], demo: true }, { headers: noStore })
  const { data, error } = await supabase.from('push_subscriptions')
    .select('id, label, endpoint_digest, created_at, last_success_at').order('created_at', { ascending: false })
  if (error) {
    console.error('Error reading push devices:', error.code)
    return NextResponse.json({ error: 'Your devices could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({
    configured: config !== null,
    publicKey: config?.publicKey ?? null,
    devices: (data ?? []).map((row) => ({ id: row.id, label: row.label, digest: row.endpoint_digest, createdAt: row.created_at, lastSuccessAt: row.last_success_at })),
  }, { headers: noStore })
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const restricted = demoRestriction('notifications')
  if (restricted) return restricted
  if (!readVapidConfig()) return NextResponse.json({ error: 'Push notifications are not available here.' }, { status: 409 })
  const parsed = registerSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'This device could not be registered.' }, { status: 400 })
  const { data, error } = await supabase.rpc('register_push_subscription', {
    p_endpoint: parsed.data.endpoint, p_p256dh: parsed.data.keys.p256dh, p_auth: parsed.data.keys.auth, p_label: parsed.data.label ?? null,
  })
  if (error) {
    if (error.hint === 'notifications') return NextResponse.json({ error: error.message }, { status: 409 })
    console.error('Error registering a push device:', error.code)
    return NextResponse.json({ error: 'This device could not be registered. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ id: data }, { status: 201, headers: noStore })
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const restricted = demoRestriction('notifications')
  if (restricted) return restricted
  const parsed = removeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  // The member's own rows only: row-level security answers for any other id or digest with zero rows.
  const query = supabase.from('push_subscriptions').delete()
  const { data, error } = await ('id' in parsed.data ? query.eq('id', parsed.data.id) : query.eq('endpoint_digest', parsed.data.digest)).select('id')
  if (error) {
    console.error('Error removing a push device:', error.code)
    return NextResponse.json({ error: 'The device could not be removed. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ removed: data?.length ?? 0 }, { headers: noStore })
}
