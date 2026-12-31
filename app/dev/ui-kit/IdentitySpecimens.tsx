'use client'

import { useState, type ReactNode } from 'react'
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { ArtistsSeen, type AttendanceRequest } from '@/components/ArtistsSeen'
import { ArtistPicture } from '@/components/artists/ArtistPicture'
import { MemberIdentity } from '@/components/MemberIdentity'
import { PossibleExistingNote } from '@/components/PossibleExistingNote'
import { AppleCandidateList } from '@/components/AppleMusicArtistPicker'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SpotifyCandidateList } from '@/components/SpotifyArtistPicker'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ShowLineup } from '@/components/ShowLineup'
import { UsernameField } from '@/components/UsernameField'
import { LineupEditor } from '@/components/show-editor/LineupEditor'
import { VenuePicker } from '@/components/show-editor/VenuePicker'
import { ReviewSpecimen } from '@/app/dev/ui-kit/ReviewSpecimen'
import { useAppLookups } from '@/components/show-editor/use-app-lookups'
import { EntityActions } from '@/components/detail/EntityActions'
import { ArtistsSeenHere } from '@/components/detail/ArtistsSeenHere'
import { CommunityFacts } from '@/components/detail/CommunityFacts'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { PersonalHistory } from '@/components/detail/PersonalHistory'
import { VenueArt } from '@/components/detail/VenueArt'
import { Badge } from '@/components/ui/badge'
import { ActionButton, IconButton } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IdentityList, IdentityRow, IdentityThumb, SelectedIdentity } from '@/components/ui/identity-row'
import type { AppleMusicCandidate } from '@/lib/apple-music'
import { communityFacts, personalHistory } from '@/lib/entity-history'
import { toEditorArtist, type EditorArtist, type VenueChoice } from '@/lib/show-editor/draft'
import { venueStampOf } from '@/lib/passport-venues'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'
import type { Release, Show, ShowArtist } from '@/lib/types'
import '@/components/show-editor/show-editor.css'
import '@/components/apple-music-picker.css'
import '@/components/spotify-picker.css'
import '@/app/shows/shows.css'
import '@/app/music/music.css'

/*
 * UI Kit specimens for artist, venue and member identities (Phase 6, MAINT-01, Phase 6A; DEC-137). Synthetic data
 * only. These are the real components: the lineup and venue of the show form and the username field call their APIs
 * only once something is typed, and the tracklist only when it is expanded (a synthetic release answers "not found").
 */

const KIT_ARTIST = '00000000-0000-4000-8000-00000000a001'

const kitLineup: ShowArtist[] = [
  { artist: 'Example Headliner', position: 'Headliner', artist_id: KIT_ARTIST, spotify_id: '', spotify_url: '' },
  { artist: 'Sample Support Act', position: 'Support', spotify_id: '', spotify_url: '' },
  { artist: 'The Local Fixture', position: 'Local', artist_id: '00000000-0000-4000-8000-00000000a002', spotify_id: '', spotify_url: '' },
]

const KIT_VENUE = '00000000-0000-4000-8000-00000000c001'
const KIT_NOW = new Date('2026-12-01T00:00:00Z')
const kitShows = ([
  ['d1', 'Sample Album Release Show', '2018-11-11T01:00:00Z'], ['d2', 'Fixture Night', '2024-03-10T01:00:00Z'], ['d3', 'Placeholder Fest: Day Two', '2025-06-28T18:00:00Z'],
  ['d4', 'Mock Tour', '2025-10-22T00:00:00Z'], ['d5', 'Example Headliner: Winter', '2026-03-15T01:00:00Z'], ['d6', 'Demo Choir', '2026-10-22T00:00:00Z'], ['d7', 'New Year Sample', '2027-01-01T02:00:00Z'],
]).map(([suffix, title, date_time]): Show => ({
  id: `00000000-0000-4000-8000-0000000000${suffix}`, title, date_time, time_local: '21:00', venue: 'Sample Arena', city: 'Example City', venue_id: KIT_VENUE,
  created_at: date_time, myStatus: 'going', show_artists: kitLineup,
}))
const kitPlace = { id: KIT_VENUE, name: 'Sample Arena', city: 'Example City', image_url: null }
const kitStamp = (shows: readonly Show[]) => venueStampOf(shows.map((show) => ({ ...show, venue_id: KIT_VENUE, place: kitPlace })), KIT_VENUE, KIT_NOW)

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
    entryIds: [`kit-${i}`], selected: i < 9 || i === 11, isNew: i === 11,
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
  // The stored entries keep the row keys the same on the server and in the browser.
  const [lineup, setLineup] = useState(() => kitLineup.map((entry, index): EditorArtist => toEditorArtist({ ...entry, entry_id: `00000000-0000-4000-8000-00000000e00${index}` })))
  const { lookups, dialog } = useAppLookups()
  const [venue, setVenue] = useState<VenueChoice>({ kind: 'text', id: null, name: 'Sample Arena', city: 'Example City' })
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

      <Specimen label="Review after a show (the card on Home and the sheet it opens; one show, and a festival with two days)" className="max-w-xl">
        <ReviewSpecimen />
      </Specimen>

      <Specimen label="Lineup of the show form: billing on the row; name, set, artist profile and order in its options" className="max-w-2xl">
        <LineupEditor lineup={lineup} onChange={setLineup} lookups={lookups} problem={() => undefined} />
        {dialog}
      </Specimen>

      <Specimen label="Venue of the show form (typed text is no choice yet: pick one or add it)" className="max-w-2xl">
        <VenuePicker value={venue} onChange={setVenue} lookups={lookups} />
      </Specimen>

      <Specimen label="Username field (the current username reads as kept, not taken)" className="max-w-md">
        <UsernameField value={username} onChange={setUsername} current="sample_member" />
      </Specimen>

      <Specimen label="Artist header (compact: monogram, primary + More menu, community facts beside it where there is room)" className="max-w-4xl">
        <EntityHeader
          variant="artist"
          art={<EntityArt name="The Sample Act" shape="round" />}
          title="The Sample Act"
          meta={<><span>Artist · Boston</span><Badge variant="info">Tracked on Music</Badge></>}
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
          aside={<CommunityFacts facts={communityFacts('artist', { pastShows: 7, upcomingShows: 2, membersAttended: 4, attendances: 11 }, { Headliner: 5, Support: 2, Local: 0, Unspecified: 0 })} />}
        />
      </Specimen>

      <Specimen label="Your history on a venue page (the sentence; first, latest and next show; the fold leads to Past shows)" className="max-w-4xl">
        <PersonalHistory kind="venue" id={KIT_VENUE} name="Sample Arena" history={personalHistory('venue', kitShows, KIT_NOW)} />
      </Specimen>

      <Specimen label="Your history: one show, and none yet" className="grid max-w-4xl gap-6">
        <PersonalHistory kind="venue" id={KIT_VENUE} name="Sample Arena" history={personalHistory('venue', kitShows.slice(0, 1), KIT_NOW)} />
        <PersonalHistory kind="artist" id={KIT_ARTIST} name="Example Headliner" history={personalHistory('artist', kitShows.slice(6), KIT_NOW)} />
      </Specimen>

      <Specimen label="Venue picture: the Passport stamp, the outline of a plan, and no visit" className="flex flex-wrap gap-6 [--detail-art:120px]">
        <VenueArt image={null} name="Sample Arena" stamp={kitStamp(kitShows)} />
        <VenueArt image={null} name="Sample Arena" stamp={kitStamp(kitShows.slice(6))} />
        <VenueArt image={null} name="Sample Arena" />
      </Specimen>

      <Specimen label="Artists you’ve seen here (more than twelve fold; six on a phone)" className="max-w-4xl">
        <ArtistsSeenHere artists={kitNames.map((name, index) => ({ key: name, id: index % 4 === 3 ? null : KIT_ARTIST, slug: null, name, image: null, shows: Math.max(1, 6 - index) }))} />
      </Specimen>

      <Specimen label="Member identity: linked to the community profile (detailed lists only)" className="flex flex-wrap gap-4">
        <MemberIdentity member={{ userId: '00000000-0000-4000-8000-000000000001', displayName: 'Alex', avatarUrl: '/dev-ui-kit/avatar-1.svg', username: 'alex_sample' }} link />
        <MemberIdentity member={{ userId: null, displayName: 'Unclaimed Name', avatarUrl: null }} link />
      </Specimen>

      <Specimen label="Artist picture (Goals, Bucket list: fills its box; without a picture the name is the picture, or the initials when small)" className="flex flex-wrap items-end gap-4 [&>span]:w-28 [&>[data-small]]:w-12">
        {['Night Example', 'The Local Fixture', 'Sample Orchestra of the Northern Harbor', 'Mock'].map((name) => <ArtistPicture key={name} name={name} />)}
        {['Night Example', 'The Local Fixture'].map((name) => <ArtistPicture key={name} name={name} small />)}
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
