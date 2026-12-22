import { ProfileShell } from '@/components/ProfileShell'
import { GoalsSection } from '@/components/goals/GoalsSection'
import { GoalsViews } from '@/components/goals/GoalsViews'

export default function GoalsPage() {
  return (
    <ProfileShell title="Goals">
      <GoalsViews current="goals" />
      <GoalsSection />
    </ProfileShell>
  )
}
