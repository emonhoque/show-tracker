'use client'

import { useState, type ReactNode } from 'react'
import { EntityStats } from '@/components/EntityPage'
import { MemberIdentity } from '@/components/MemberIdentity'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ShowArtistsManager } from '@/components/ShowArtistsManager'
import { ShowLineup } from '@/components/ShowLineup'
import { UsernameField } from '@/components/UsernameField'
import { VenueField, type VenueValue } from '@/components/VenueField'
import { Card, CardContent } from '@/components/ui/card'
import type { Release, ShowArtist } from '@/lib/types'
import '@/app/shows/shows.css'
import '@/app/music/music.css'

/*
 * UI Kit specimens for artist, venue and member identities (Phase 6, MAINT-01, Phase 6A; DEC-137). Synthetic data
 * only. These are the real components: the artist selector, the venue field and the username field call their APIs
 * only once something is typed, and the tracklist only when it is expanded (a synthetic release answers "not found").
 */

const KIT_ARTIST = '00000000-0000-4000-8000-00000000a001'

const kitLineup: ShowArtist[] = [
  { artist: 'Example Headliner', position: 'Headliner', artist_id: KIT_ARTIST, spotify_id: '', spotify_url: '' },
  { artist: 'Sample Support Act', position: 'Support', spotify_id: '', spotify_url: '' },
  { artist: 'The Local Fixture', position: 'Local', artist_id: '00000000-0000-4000-8000-00000000a002', spotify_id: '', spotify_url: '' },
]

const kitRelease: Release = {
  id: '00000000-0000-4000-8000-00000000b001',
  artist_id: KIT_ARTIST,
  spotify_id: 'kit',
  name: 'Synthetic Long Player',
  release_type: 'album',
  release_date: '2026-11-20',
  total_tracks: 11,
  artists: [{ id: 'kit', name: 'Example Headliner' }],
  created_at: '2026-11-20T00:00:00Z',
}

function Specimen({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className={className}>{children}</div>
    </div>
  )
}

export function IdentitySpecimens() {
  const [lineup, setLineup] = useState<ShowArtist[]>(kitLineup)
  const [venue, setVenue] = useState<VenueValue>({ venue_id: null, venue: 'Sample Arena', city: 'Example City' })
  const [username, setUsername] = useState('sample_member')

  return (
    <>
      <Specimen label="Lineup (linked identity, unresolved billed name, billing groups)" className="max-w-md">
        <Card><CardContent><ShowLineup artists={kitLineup} /></CardContent></Card>
      </Specimen>

      <Specimen label="Artist selector (Add and Edit Show): billing, order, billed names, link and unlink" className="max-w-2xl">
        <ShowArtistsManager showArtists={lineup} onArtistsChange={setLineup} />
      </Specimen>

      <Specimen label="Venue field (unlinked: search, use or create)" className="max-w-2xl">
        <VenueField value={venue} onChange={setVenue} />
      </Specimen>

      <Specimen label="Username field (the current username reads as kept, not taken)" className="max-w-md">
        <UsernameField value={username} onChange={setUsername} current="sample_member" />
      </Specimen>

      <Specimen label="Artist and venue statistics" className="max-w-3xl">
        <EntityStats
          stats={{
            community: { pastShows: 7, upcomingShows: 2, membersAttended: 4, attendances: 11 },
            personal: { attended: 3, firstAttended: '2024-03-09T00:00:00Z', lastAttended: '2026-10-02T00:00:00Z', upcomingGoing: 1, upcomingMaybe: 1 },
          }}
          extra={[['As headliner', '5']]}
        />
      </Specimen>

      <Specimen label="Member identity: linked to the community profile (detailed lists only)" className="flex flex-wrap gap-4">
        <MemberIdentity member={{ userId: '00000000-0000-4000-8000-000000000001', displayName: 'Alex', avatarUrl: '/dev-ui-kit/avatar-1.svg', username: 'alex_sample' }} link />
        <MemberIdentity member={{ userId: null, displayName: 'Unclaimed Name', avatarUrl: null }} link />
      </Specimen>

      <Specimen label="Release with artist link and expandable tracklist (artist page)" className="release-grid max-w-sm">
        <ReleaseCard release={kitRelease} linkArtist showTracklist />
      </Specimen>
    </>
  )
}
