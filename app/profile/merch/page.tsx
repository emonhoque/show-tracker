import { FeaturePage } from '@/components/features/FeaturePage'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readMerch } from '@/app/api/merch/route'
import { GET as readStats } from '@/app/api/merch/stats/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readProfile } from '@/app/api/profile/route'
import MerchPage from './MerchPage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Merch page (MerchPage.tsx) with the member's collection and its figures.
export default function Page() {
  return (
    <PageAnswers reads={[
      { url: '/api/profile', handler: readProfile },
      { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      { url: '/api/merch', handler: readMerch },
      { url: '/api/merch/stats', handler: readStats },
    ]}>
      <FeaturePage feature="merch"><MerchPage /></FeaturePage>
    </PageAnswers>
  )
}
