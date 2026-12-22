import { ProfileShell } from '@/components/ProfileShell'
import { GoalsSection } from '@/components/goals/GoalsSection'
import { GoalsViews } from '@/components/goals/GoalsViews'
import { PassportSection } from '@/components/passport/PassportSection'

// The Profile tab "Goals & Passport" (WS-J). Each feature is its own section, so either can be removed on its own, but they share
// this page, its layout and the tab entry in components/ProfileTabs.tsx. Reverting one feature's commits therefore means also deleting
// that feature's section here (Goals: GoalsSection; Passport: PassportSection); reverting both removes this page and the tab entry.
// Goals and the Passport also share lib/place-identity.ts (the city identity) and lib/goal-facts.ts (the attended shows).
export default function GoalsPage() {
  return (
    <ProfileShell title="Goals & Passport">
      <GoalsViews current="goals" />
      <div className="goals-page">
        <GoalsSection />
        <PassportSection />
      </div>
    </ProfileShell>
  )
}
