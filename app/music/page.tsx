import type { Metadata } from 'next'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import { PageAnswers } from '@/lib/page-answers.server'
import { catalogPageUrl } from '@/lib/release-catalog'
import { GET as readReleases } from '@/app/api/releases/route'
import './music.css'

const WEEKS = 13

export const metadata: Metadata = { title: 'Music' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

export default function MusicPage() {
  return (
    <main id="main-content" tabIndex={-1} className="music-page">
      <PageAnswers reads={[{ url: catalogPageUrl({ days: 30, weeks: WEEKS }), handler: readReleases }]}>
        <ReleasesFeed weeks={WEEKS} rangeLabel="90 days" />
      </PageAnswers>
      <PWAFeatures />
    </main>
  )
}
