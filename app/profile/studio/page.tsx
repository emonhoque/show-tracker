import { GET as readJournal } from '@/app/api/journal/route'
import { GET as readStudio } from '@/app/api/studio/route'
import { FeaturePage } from '@/components/features/FeaturePage'
import { StudioHome } from '@/components/studio/StudioHome'
import { PageAnswers } from '@/lib/page-answers.server'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds nothing a member made: that is this
// tab's (lib/studio/own.ts, lib/journal/shelf.ts).
export const unstable_dynamicStaleTime = 300

export default function StudioPage() {
  return (
    <FeaturePage feature="studio">
      <PageAnswers reads={[{ url: '/api/studio', handler: readStudio }, { url: '/api/journal', handler: readJournal }]}><StudioHome /></PageAnswers>
    </FeaturePage>
  )
}
