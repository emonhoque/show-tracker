import Link from '@/components/PressLink'
import { Ticket } from 'lucide-react'
import { ReleaseCard } from '@/components/ReleaseCard'
import type { HomeRelease } from '@/lib/dashboard/types'
import '@/app/music/music.css'

/** Six recent releases in the Music page's release card; one by an artist the member is about to see names the show. */
export function NewMusic({ releases }: { releases: readonly HomeRelease[] }) {
  if (releases.length === 0) return <p className="home-quiet">No new releases in the last few weeks.</p>
  return (
    <div className="release-tiles">
      <div className="release-grid">
        {releases.map(({ show, ...release }) => (
          <ReleaseCard key={release.id} release={release} layout="tile"
            note={show && <p className="home-release-show"><Ticket aria-hidden="true" /><Link href={show.href} prefetch={false}>{show.label}</Link></p>} />
        ))}
      </div>
    </div>
  )
}
