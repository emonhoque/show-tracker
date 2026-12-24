import { Suspense } from 'react'
import { ProfileShell } from '@/components/ProfileShell'
import { PassportBody } from '@/components/passport/PassportBody'
import { PassportLoading } from '@/components/passport/PassportLoading'
import { fromTap, within } from '@/lib/page-answers.server'

// The router keeps the page for a while, so opening it again shows it at once; KeptPage has it read again behind what is shown.
export const unstable_dynamicStaleTime = 300

/** How long a tap waits for the booklet itself: a part that follows, however closely, first shows its placeholder, which React then leaves for 0.3 seconds. */
const TAP_PATIENCE_MS = 400

export default async function PassportPage() {
  const reading = PassportBody()
  reading.catch(() => {}) // it is shown below, and a failure with it
  const whole = await fromTap() ? await within(reading.then((body) => ({ body })), TAP_PATIENCE_MS) : null
  return (
    <ProfileShell title="Passport">
      <Suspense fallback={<PassportLoading />}>{whole ? whole.body : reading}</Suspense>
    </ProfileShell>
  )
}
