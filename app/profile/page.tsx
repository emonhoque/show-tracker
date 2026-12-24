import { headers } from 'next/headers'
import { yearHistoryUrl } from '@/lib/costs'
import { PageAnswers } from '@/lib/page-answers.server'
import { profileOverviewUrl } from '@/lib/profile-overview'
import { showYear } from '@/lib/show-calendar'
import { GET as readYear } from '@/app/api/costs/shows/route'
import { GET as readProfile } from '@/app/api/profile/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readOverview } from '@/app/api/profile/overview/route'
import ProfilePage from './ProfilePage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Profile page (ProfilePage.tsx) with what it opens on: the member, this year's shows and spending, and the figures. A phone also
// lists the sections with a fact each; a wider screen has tabs. A wrong guess about the screen costs one request, nothing else.
export default async function Page() {
  const phone = /\bMobile\b/.test((await headers()).get('user-agent') ?? '')
  return (
    <PageAnswers reads={[
      { url: '/api/profile', handler: readProfile },
      { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      { url: yearHistoryUrl(showYear(new Date())), handler: readYear },
      { url: profileOverviewUrl(phone), handler: readOverview },
    ]}>
      <ProfilePage />
    </PageAnswers>
  )
}
