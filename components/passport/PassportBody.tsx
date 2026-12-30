import { KeptPage } from '@/components/KeptPage'
import { PassportFailure } from '@/components/passport/PassportFailure'
import { PassportLoading } from '@/components/passport/PassportLoading'
import { PassportViews } from '@/components/passport/PassportViews'
import type { FeatureState } from '@/lib/feature-access'
import { featureStateFor } from '@/lib/feature-access.server'
import { readPassportPage, type PassportPageData } from '@/lib/passport.server'
import { appDay } from '@/lib/show-calendar'
import { readAsMember } from '@/lib/supabase/server'

/** The member's own Passport, read on the server with their own session. Nothing is requested by the browser. */
export async function PassportBody() {
  const now = new Date()
  // Read beside the check of the session, and handed over only once that has passed. When the member joined comes from the check itself.
  const answer = await readAsMember(async ({ supabase, user }) =>
    readWhileOn(await featureStateFor(supabase, 'passport'), () => readPassportPage(supabase, { id: user.id, created_at: '' }, now)))
  if (!answer.user) return null
  const { user, value: data } = answer
  // While it is off nothing is read, and the page around this says so.
  if (data === 'off') return null
  if (!data) return <PassportFailure />
  const holder = { ...data.holder, since: user.created_at ? appDay(user.created_at) : null }
  return (
    <KeptPage page="passport" drawnAt={now.toISOString()} waiting={<PassportLoading />}>
      <PassportViews accountId={user.id} {...data} holder={holder} />
    </KeptPage>
  )
}

/** "off" while it is off; null when it could not be read, or when nobody could say whether it is on. */
const readWhileOn = async (state: FeatureState | null, read: () => Promise<PassportPageData>) => (state === null ? null : state === 'off' ? 'off' as const : readOrNull(read))

async function readOrNull(read: () => Promise<PassportPageData>): Promise<PassportPageData | null> {
  try { return await read() } catch { return null }
}
