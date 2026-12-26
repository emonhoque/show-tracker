import { FeaturePage } from '@/components/features/FeaturePage'
import { PageAnswers } from '@/lib/page-answers.server'
import { yearHistoryUrl } from '@/lib/costs'
import { profileOverviewUrl } from '@/lib/profile-overview'
import { showYear } from '@/lib/show-calendar'
import { GET as readYear } from '@/app/api/costs/shows/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readOverview } from '@/app/api/profile/overview/route'
import SpendingPage from './SpendingPage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Spending page (SpendingPage.tsx) with this year's shows, their expenses and the figures.
export default function Page() {
  return (
    <PageAnswers reads={[
      { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      { url: yearHistoryUrl(showYear(new Date())), handler: readYear },
      { url: profileOverviewUrl(false), handler: readOverview },
    ]}>
      <FeaturePage feature="spending"><SpendingPage /></FeaturePage>
    </PageAnswers>
  )
}
