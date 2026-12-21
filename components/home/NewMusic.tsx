import { ReleaseCard } from '@/components/ReleaseCard'
import type { Release } from '@/lib/types'
import '@/app/music/music.css'

/** Six recent releases from the community catalog, in the Music page's compact release card. */
export function NewMusic({ releases }: { releases: Release[] }) {
  if (releases.length === 0) return <p className="home-quiet">No new releases in the last few weeks.</p>
  return (
    <div className="release-tiles home-music-tiles">
      <div className="release-grid">
        {releases.map((release) => <ReleaseCard key={release.id} release={release} layout="tile" />)}
      </div>
    </div>
  )
}
