import type { Metadata } from 'next'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import { PageAnswers } from '@/lib/page-answers.server'
import { MUSIC_WEEKS } from '@/lib/tab-answers'
import { tabReads } from '@/lib/tab-reads.server'
import './music.css'

export const metadata: Metadata = { title: 'Music' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 1800

export default function MusicPage() {
  return (
    <main id="main-content" tabIndex={-1} className="music-page">
      <PageAnswers reads={tabReads('/music', false)}>
        <ReleasesFeed weeks={MUSIC_WEEKS} rangeLabel="90 days" />
      </PageAnswers>
      <PWAFeatures />
    </main>
  )
}
