import { PWAFeatures } from '@/components/PWAFeatures'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import './music.css'

export default function MusicPage() {
  return (
    <main className="music-page">
      <ReleasesFeed weeks={13} />
      <PWAFeatures />
    </main>
  )
}
