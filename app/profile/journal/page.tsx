import { GET as readJournal } from '@/app/api/journal/route'
import { FeaturePage } from '@/components/features/FeaturePage'
import { JournalHome } from '@/components/studio/JournalHome'
import { PageAnswers } from '@/lib/page-answers.server'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no cards of its own: those are this
// tab's (lib/journal/shelf.ts).
export const unstable_dynamicStaleTime = 300

export default function JournalPage() {
  return (
    <FeaturePage feature="journal">
      <PageAnswers reads={[{ url: '/api/journal', handler: readJournal }]}><JournalHome /></PageAnswers>
    </FeaturePage>
  )
}
