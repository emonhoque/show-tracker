import { NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { sendSelfTest } from '@/lib/notifications/self-test'
import { notificationRuntime } from '@/lib/notifications/runtime.server'
import { signInNotChecked } from '@/lib/auth/refusal'

// "Send me a test" (FT-0227): one notification to the signed-in member's own devices, so they can check that push reaches
// this phone (the installed web app, permission, Focus modes) without waiting for a real event. It cannot name another member:
// the id comes from the verified, active session. Once every 30 seconds. Retained elevation: the sender reads the member's own
// device keys, which no API role can; the admin client is created only after getActiveMember() has answered.

export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'private, no-store' }

export async function POST() {
  const { supabase, user } = await getActiveMember()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const restricted = demoRestriction('notifications')
  if (restricted) return restricted
  try {
    const { store, sender } = notificationRuntime()
    if (!sender) return NextResponse.json({ error: 'Push notifications are not available here.' }, { status: 409 })
    const result = await sendSelfTest(store, sender, user.id)
    if (result.status === 'rate_limited') return NextResponse.json({ error: 'Wait a few seconds before sending another test.' }, { status: 429, headers: noStore })
    if (result.status === 'no_devices') return NextResponse.json({ error: 'Turn notifications on for this device first.' }, { status: 409, headers: noStore })
    return NextResponse.json(result, { headers: noStore })
  } catch (error) {
    console.error('Error sending the test notification:', error instanceof Error ? error.name : 'unexpected')
    return NextResponse.json({ error: 'The test could not be sent. Try again.' }, { status: 503 })
  }
}
