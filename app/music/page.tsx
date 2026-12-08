import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import './music.css'

export default function MusicPage() {
  return (
    <main id="main-content" tabIndex={-1} className="music-page">
      <ReleasesFeed weeks={13} rangeLabel="90 days" />
      <PWAFeatures />
    </main>
  )
}
