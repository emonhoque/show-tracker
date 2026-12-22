import { Suspense } from 'react'
import { ProfileShell } from '@/components/ProfileShell'
import { PassportBody } from '@/components/passport/PassportBody'
import { PassportLoading } from '@/components/passport/PassportLoading'

export default function PassportPage() {
  return (
    <ProfileShell title="Passport">
      <Suspense fallback={<PassportLoading />}><PassportBody /></Suspense>
    </ProfileShell>
  )
}
