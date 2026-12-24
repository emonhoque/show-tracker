import { fromPhone, PageAnswers } from '@/lib/page-answers.server'
import { tabReads } from '@/lib/tab-reads.server'
import ProfilePage from './ProfilePage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 1800

// The Profile page (ProfilePage.tsx) with what it opens on: the member, this year's shows and spending, and the figures. A phone also
// lists the sections with a fact each; a wider screen has tabs. A wrong guess about the screen costs one request, nothing else.
export default async function Page() {
  const phone = await fromPhone()
  return (
    <PageAnswers reads={tabReads('/profile', phone)}>
      <ProfilePage />
    </PageAnswers>
  )
}
