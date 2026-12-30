import { FeaturePage } from '@/components/features/FeaturePage'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readBadges } from '@/app/api/badges/route'
import { GET as readProfile } from '@/app/api/profile/route'
import BadgesPage from './BadgesPage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Badges page (BadgesPage.tsx) with the member's own badges.
export default function Page() {
  return (
    <PageAnswers reads={[{ url: '/api/profile', handler: readProfile }, { url: '/api/badges', handler: readBadges }]}>
      <FeaturePage feature="badges"><BadgesPage /></FeaturePage>
    </PageAnswers>
  )
}
