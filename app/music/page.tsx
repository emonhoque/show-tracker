import type { Metadata } from 'next'
import Link from 'next/link'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import './music.css'

export const metadata: Metadata = { title: 'Music' }

export default function MusicPage() {
  return (
    <main id="main-content" tabIndex={-1} className="music-page">
      <p className="music-bucket-link"><Link href="/music/bucket-list">Your bucket list</Link></p>
      <ReleasesFeed weeks={13} rangeLabel="90 days" />
      <PWAFeatures />
    </main>
  )
}
