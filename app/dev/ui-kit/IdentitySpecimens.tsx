'use client'

import { useState, type ReactNode } from 'react'
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { ArtistsSeen, type AttendanceRequest } from '@/components/ArtistsSeen'
import { EntityFigures } from '@/components/EntityPage'
import { MemberIdentity } from '@/components/MemberIdentity'
import { PossibleExistingNote } from '@/components/PossibleExistingNote'
import { AppleCandidateList } from '@/components/AppleMusicArtistPicker'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SpotifyCandidateList } from '@/components/SpotifyArtistPicker'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ShowArtistsManager } from '@/components/ShowArtistsManager'
import { ShowLineup } from '@/components/ShowLineup'
import { UsernameField } from '@/components/UsernameField'
import { VenueField, type VenueValue } from '@/components/VenueField'
import { EntityActions } from '@/components/detail/EntityActions'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { Badge } from '@/components/ui/badge'
import { ActionButton, IconButton } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IdentityList, IdentityRow, IdentityThumb, SelectedIdentity } from '@/components/ui/identity-row'
import type { AppleMusicCandidate } from '@/lib/apple-music'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'
import type { Release, ShowArtist } from '@/lib/types'
import '@/components/apple-music-picker.css'
import '@/components/spotify-picker.css'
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
  artists: [{ id: 'kit', name: 'Example Headliner' }, { id: 'kit-2', name: 'Sample Collaborator' }, { id: 'kit-3', name: 'Guest Without Profile' }, { id: 'kit-4', name: 'Unlinked Guest' }],
  created_at: '2026-11-20T00:00:00Z',
  // MAINT-15 part D: a collaboration names each artist on its own; synthetic credits, no real Spotify IDs.
  credits: [
    { name: 'Example Headliner', artistId: KIT_ARTIST, slug: 'example-headliner', spotifyId: null },
    { name: 'Sample Collaborator', artistId: '00000000-0000-4000-8000-00000000a002', slug: null, spotifyId: null },
    { name: 'Guest Without Profile', artistId: null, slug: null, spotifyId: 'x'.repeat(22) },
    { name: 'Unlinked Guest', artistId: null, slug: null, spotifyId: null },
  ],
}

const kitCandidates: SpotifyCandidate[] = [
  { id: 'kitSpotifyAAAAAAAAAAA1', name: 'Example Headliner', genres: ['melodic bass', 'future garage'], image_url: null, profile_url: 'https://open.spotify.com/artist/kitSpotifyAAAAAAAAAAA1', show_tracker: null },
  { id: 'kitSpotifyBBBBBBBBBBB2', name: 'Example Headliner', genres: [], image_url: null, profile_url: 'https://open.spotify.com/artist/kitSpotifyBBBBBBBBBBB2', show_tracker: { id: KIT_ARTIST, artist_name: 'Example Headliner (Boston)', is_active: true } },
  { id: 'kitSpotifyCCCCCCCCCCC3', name: 'Examples of Headliners', genres: ['house'], image_url: null, profile_url: 'https://open.spotify.com/artist/kitSpotifyCCCCCCCCCCC3', show_tracker: null },
]

function SpotifyCandidateSpecimen() {
  const [value, setValue] = useState<string | null>(null)
  return (
    <div className="spotify-picker">
      <SpotifyCandidateList name="Example Headliner" candidates={kitCandidates} value={value} onChange={(candidate) => setValue(candidate.id)}
        groupName="kit-spotify-candidates" legend="Spotify profiles for Example Headliner" />
    </div>
  )
}

const kitAppleCandidates: AppleMusicCandidate[] = [
  { id: '1000000001', name: 'Example Headliner', genre: 'Alternative', profile_url: 'https://music.apple.com/us/artist/example-headliner/1000000001', show_tracker: null },
  { id: '1000000002', name: 'Example Headliner', genre: null, profile_url: 'https://music.apple.com/us/artist/example-headliner/1000000002', show_tracker: { id: KIT_ARTIST, artist_name: 'Example Headliner (Boston)' } },
  { id: '1000000003', name: 'Examples of Headliners', genre: 'House', profile_url: 'https://music.apple.com/us/artist/examples-of-headliners/1000000003', show_tracker: null },
]

function AppleCandidateSpecimen() {
  const [value, setValue] = useState<string | null>(null)
  return (
    <AppleCandidateList name="Example Headliner" candidates={kitAppleCandidates} value={value} onChange={(candidate) => setValue(candidate.id)}
      groupName="kit-apple-candidates" legend="Apple Music profiles for Example Headliner" />
  )
}

const kitNames = [
  'Example Headliner', 'Sample Support Act', 'The Local Fixture', 'Placeholder Parade', 'Mock Orchestra', 'Demo Choir',
  'Synthetic Youth', 'Fixture Fields', 'Stand-in Society', 'Draft Dodgers', 'Specimen Club', 'Dummy Rotation',
]
const kitSheet = {
  eligible: true,
  custom: true,
  lineupRevision: 1,
  stateVersion: 1,
  artists: kitNames.map((name, i) => ({
    key: `name:${name}`, name, note: null, billing: i === 0 ? 'Headliner' : i < 6 ? 'Support' : 'Local',
    entryIds: [`kit-${i}`], selected: i < 9, isNew: i === 11,
  })),
}
/** Answers the sheet's three requests locally. Clearing every artist shows the badge confirmation. */
const kitAttendance: AttendanceRequest = async (url, init) => {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  if (url.endsWith('/preview')) {
    const cleared = JSON.parse(String(init?.body)).custom && JSON.parse(String(init?.body)).entryIds.length === 0
    return answer({ badges: cleared ? [{ key: 'kit', scope_year: 2026, name: 'Sample badge', description: 'A made-up requirement' }] : [] })
  }
  return answer(init?.method === 'PUT' ? { stateVersion: 2 } : kitSheet)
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

      <Specimen label="Festival lineup (one entry per artist across days, days after the name, unlinked act marked)" className="max-w-md">
        <Card><CardContent><ShowLineup artists={kitLineup} note={(artist) => artist.artist_id ? 'Fri 10, Sat 11' : 'Sat 11 · not linked'} /></CardContent></Card>
      </Specimen>

      <Specimen label="Artists Seen (action row of a past show marked Went; opens the sheet)" className="max-w-md">
        <Card><CardContent><ArtistsSeen showId="kit-show" needsReview request={kitAttendance} /></CardContent></Card>
      </Specimen>

      <Specimen label="Artist selector (Add and Edit Show): billing and remove on the row; names, artist profile and order in its menu" className="max-w-2xl">
        <ShowArtistsManager showArtists={lineup} onArtistsChange={setLineup} />
      </Specimen>

      <Specimen label="Venue field (unlinked: search, use or create)" className="max-w-2xl">
        <VenueField value={venue} onChange={setVenue} />
      </Specimen>

      <Specimen label="Username field (the current username reads as kept, not taken)" className="max-w-md">
        <UsernameField value={username} onChange={setUsername} current="sample_member" />
      </Specimen>

      <Specimen label="Entity detail header, actions and statistics (monogram, primary + More menu, FigureGroups)" className="max-w-4xl">
        <EntityHeader
          art={<EntityArt name="The Sample Act" shape="round" />}
          title="The Sample Act"
          meta={<><span>Artist · Boston</span><Badge variant="info">Tracked on Music</Badge></>}
          description="Shared tinted header with monogram fallback, overflow menu and FigureGroup columns."
          actions={(
            <EntityActions
              label="Artist actions"
              primary={<ActionButton type="button"><ExternalLink aria-hidden="true" />Open link</ActionButton>}
              menu={[
                { label: 'Edit artist', icon: <Pencil aria-hidden="true" />, onSelect: () => {} },
                { label: 'Delete artist', icon: <Trash2 aria-hidden="true" />, danger: true, onSelect: () => {} },
              ]}
            />
          )}
          figures={(
            <EntityFigures
              stats={{
                community: { pastShows: 7, upcomingShows: 2, membersAttended: 4, attendances: 11 },
                personal: { attended: 3, firstAttended: '2024-03-09T00:00:00Z', lastAttended: '2026-10-02T00:00:00Z', upcomingGoing: 1, upcomingMaybe: 1 },
              }}
              includeHistorical
              communityNote="Billed: headlined 5 · support 2 · local support 0"
            />
          )}
        />
      </Specimen>

      <Specimen label="Member identity: linked to the community profile (detailed lists only)" className="flex flex-wrap gap-4">
        <MemberIdentity member={{ userId: '00000000-0000-4000-8000-000000000001', displayName: 'Alex', avatarUrl: '/dev-ui-kit/avatar-1.svg', username: 'alex_sample' }} link />
        <MemberIdentity member={{ userId: null, displayName: 'Unclaimed Name', avatarUrl: null }} link />
      </Specimen>

      <Specimen label="Identity rows and selected identity (artist, venue, show, group, release)" className="grid max-w-md gap-4">
        <Card>
          <CardContent className="py-2">
            <IdentityList>
              <IdentityRow
                thumb={<IdentityThumb kind="artist" />}
                title="Example Headliner"
                meta="45,200 followers · melodic bass, future garage"
                actions={<IconButton label="Add Example Headliner" variant="outline"><Plus /></IconButton>}
              />
              <IdentityRow
                thumb={<IdentityThumb kind="venue" />}
                title="Sample Hall"
                meta="12 Harbor Way · Boston"
              />
              <IdentityRow
                thumb={<IdentityThumb kind="group" />}
                title="Sample Tour"
                meta="Tour · 4 stops"
              />
              <IdentityRow
                thumb={<IdentityThumb kind="release" />}
                title="Sample Single"
                meta="Example Headliner · Single · Nov 14, 2026"
              />
            </IdentityList>
          </CardContent>
        </Card>
        <SelectedIdentity
          label="Purchased at show"
          thumb={<IdentityThumb kind="show" size={32} />}
          title="Sample Night"
          meta="Sample Hall · Nov 14, 2026"
          action="Clear"
          onAction={() => {}}
        />
      </Specimen>

      <Specimen label="Spotify suggestions (Bulk Import review, artist Spotify dialog): nothing pre-selected; a same name is a label, not a choice; a profile Show Tracker already holds says so" className="max-w-xl">
        <SpotifyCandidateSpecimen />
      </Specimen>

      <Specimen label="Apple Music profiles (artist Apple Music dialog, Bulk matching): nothing pre-selected here; a same name is a label; a profile another artist holds says so and cannot be chosen" className="max-w-xl">
        <AppleCandidateSpecimen />
      </Specimen>

      <Specimen label="Apple Music profile link beside Spotify (artist page, Tracked artists): shown only for a valid linked profile; the name is on the control, the glyph is decorative" className="max-w-md">
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="outline" asChild><a href="https://open.spotify.com/artist/kitSpotifyAAAAAAAAAAA1" target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Spotify</a></ActionButton>
          <ActionButton variant="outline" asChild><a href="https://music.apple.com/us/artist/example-headliner/1000000001" target="_blank" rel="noopener noreferrer"><AppleMusicIcon />Open in Apple Music</a></ActionButton>
        </div>
      </Specimen>

      <Specimen label="Possible existing artist (B-91): informational note where a Spotify artist can be tracked" className="max-w-md">
        <PossibleExistingNote artists={[{ id: KIT_ARTIST, slug: 'example-headliner', artist_name: 'Example Headliner', disambiguation: 'Boston' }]} />
      </Specimen>

      <Specimen label="Collaborative release on its first artist's page: each other credit links on its own, always in the app (profile, else the Spotify artist view, else plain text), with an expandable tracklist" className="release-grid max-w-sm">
        <ReleaseCard release={kitRelease} currentArtistId={KIT_ARTIST} showTracklist />
      </Specimen>

      <Specimen label="Release with a stored Apple Music link (MAINT-21): icon-only Spotify and Apple Music actions; without a link the card is unchanged" className="release-grid max-w-sm">
        <ReleaseCard release={{
          ...kitRelease, id: '00000000-0000-4000-8000-00000000b002', name: 'Synthetic Single', release_type: 'single', total_tracks: 1,
          spotify_url: 'https://open.spotify.com/album/kit', apple_music_id: '1000001', apple_music_kind: 'album',
          apple_music_url: 'https://music.apple.com/us/album/synthetic-single/1000001',
        }} />
      </Specimen>
    </>
  )
}
