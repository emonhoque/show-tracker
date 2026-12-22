import { ProfileShell } from '@/components/ProfileShell'
import { GoalsSection } from '@/components/goals/GoalsSection'

export default function GoalsPage() {
  return (
    <ProfileShell title="Goals">
      <GoalsSection />
    </ProfileShell>
  )
}
