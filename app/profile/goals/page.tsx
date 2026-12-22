import { ProfileShell } from '@/components/ProfileShell'
import { GoalsSection } from '@/components/goals/GoalsSection'

// The Profile tab "Goals & Passport" (WS-J). Each feature is its own section, so either can be removed on its own.
export default function GoalsPage() {
  return (
    <ProfileShell title="Goals & Passport">
      <div className="goals-page">
        <GoalsSection />
      </div>
    </ProfileShell>
  )
}
