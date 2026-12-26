import { FeaturePage } from '@/components/features/FeaturePage'
import { ProfileShell } from '@/components/ProfileShell'
import { GoalsSection } from '@/components/goals/GoalsSection'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readGoals } from '@/app/api/goals/route'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

export default function GoalsPage() {
  return (
    <FeaturePage feature="goals">
      <ProfileShell title="Goals">
        <PageAnswers reads={[{ url: '/api/goals', handler: readGoals }]}><GoalsSection /></PageAnswers>
      </ProfileShell>
    </FeaturePage>
  )
}
