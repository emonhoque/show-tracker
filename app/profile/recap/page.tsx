import { FeaturePage } from '@/components/features/FeaturePage'
import { PageAnswers } from '@/lib/page-answers.server'
import { periodOf, RECAP_BADGES_URL, recapUrl, spendingUrl } from '@/lib/recap-urls'
import { appYear } from '@/lib/show-calendar'
import { GET as readBadges } from '@/app/api/badges/route'
import { GET as readSpending } from '@/app/api/costs/summary/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readProfile } from '@/app/api/profile/route'
import { GET as readRecap } from '@/app/api/recap/route'
import RecapPage from './RecapPage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Recap page (RecapPage.tsx) with the Recap its address names, this year's without one, the member's spending and their badges.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const asked = (await searchParams).year
  const year = periodOf(typeof asked === 'string' ? asked : null, appYear(new Date()))
  return (
    <PageAnswers reads={[
      { url: '/api/profile', handler: readProfile },
      { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      { url: recapUrl(year), handler: readRecap },
      { url: spendingUrl(year), handler: readSpending },
      { url: RECAP_BADGES_URL, handler: readBadges },
    ]}>
      <FeaturePage feature="recap"><RecapPage /></FeaturePage>
    </PageAnswers>
  )
}
