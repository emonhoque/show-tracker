'use client'

// Step one of the import review (V2.2.5): the artists, venues and groups of the package, one compact row each. Only a Spotify, Apple Music or
// SoundCloud profile decides an artist by itself; a matching name is offered and waits for a press.
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { MapPin, MoreHorizontal, Users } from 'lucide-react'
import { ArtistSearch, ArtistThumb } from '@/components/show-editor/LineupEditor'
import { NewVenueFields, VenuePicker } from '@/components/show-editor/VenuePicker'
import type { NewVenue } from '@/components/show-editor/lookups'
import { Button, IconButton } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { placeLabel } from '@/lib/place-label'
import type { VenueChoice } from '@/lib/show-editor/draft'
import { packageRef, packageVenue, venueFields } from '@/lib/show-import/editor-draft'
import type { ImportManifest } from '@/lib/show-import/contract'
import {
  analyzeGroup, applicableGroups, canonicalEntity, effectiveVenue, entityKey, groupInput, groupNoneNote, groupProposalNote, nameKey, packageTwins, remainingWithoutSpotify, spotifyChoiceConflict, zoneQuestion,
  type EntityKind, type ExistingArtist, type ExistingGroup, type ExistingVenue, type MatchReason, type Resolution, type ReviewContext, type ZoneQuestion,
} from '@/lib/show-import/review'
import { acceptSuggestions, confirmZone, createWithoutSpotify, decide, pickRecord, takeZone, type AnyCandidate, type ReviewState } from '@/lib/show-import/review-state'
import { SUGGESTION_LIMITS, type SpotifyCandidate, type SuggestionQueue } from '@/lib/spotify-suggestions'
import { zoneName } from '@/lib/time'
import { useReviewLookups } from './use-review-lookups'
import { plural, zoneWords } from './words'

const REASON: Partial<Record<MatchReason, string>> = { spotify: 'same Spotify profile', profile: 'same profile', alias: 'also known by this name', similar: 'similar name' }
interface Row { kind: EntityKind; ref: string; name: string }
/** One answer a row offers. */
interface Offer { key: string; title: string; detail: string; image?: string | null; choose: (state: ReviewState) => ReviewState }

/** The entries the shows still use: one that nothing names any more needs no answer. */
export function usedEntities(state: ReviewState): Row[] {
  const { manifest, shows } = state
  const used = new Set(shows.flatMap((show) => [entityKey('venue', show.venue), ...(show.group ? [entityKey('group', show.group)] : []), ...show.lineup.map((entry) => entityKey('artist', entry.artist))]))
  const rows: Row[] = [
    ...manifest.artists.map(({ ref, name }): Row => ({ kind: 'artist', ref, name })), ...manifest.venues.map(({ ref, name }): Row => ({ kind: 'venue', ref, name })),
    ...(manifest.groups ?? []).map(({ ref, name }): Row => ({ kind: 'group', ref, name })),
  ]
  // What another entry is "the same as" is needed too.
  const all = new Map(rows.map((row) => [entityKey(row.kind, row.ref), row]))
  for (const key of used) { const answer = state.entities.get(key)?.resolution; if (answer?.mode === 'same') used.add(entityKey(all.get(key)!.kind, answer.ref)) }
  return rows.filter((row) => used.has(entityKey(row.kind, row.ref)))
}
/** What is still to answer about the clock of a venue; the row of the entry that decides it asks. */
const openZone = (state: ReviewState, { kind, ref }: Row) => { const question = kind === 'venue' ? zoneQuestion(state, ref) : null; return question?.ref === ref ? question : null }
export const openEntities = (state: ReviewState) => usedEntities(state).filter((row) => !canonicalEntity(state.entities, row.kind, row.ref) || openZone(state, row))

export function PackageEntities({ state, ctx, queue, onChange }: { state: ReviewState; ctx: ReviewContext; queue: SuggestionQueue; onChange: (change: (state: ReviewState) => ReviewState) => void }) {
  const status = useSyncExternalStore(queue.subscribe, queue.getStatus, queue.getStatus)
  const rows = usedEntities(state)
  const open = openEntities(state)
  const asks = (row: Row) => state.asked.has(entityKey(row.kind, row.ref)) || openZone(state, row) !== null
  const listed = rows.filter(asks)
  const rest = rows.filter((row) => !asks(row))

  useEffect(() => {
    for (const { ref, name, spotify_id } of state.manifest.artists) if (!spotify_id && !state.entities.get(entityKey('artist', ref))?.resolution) queue.suggest(name)
  }, [state.manifest, state.entities, queue])

  const count = (kind: EntityKind) => open.filter((row) => row.kind === kind).length
  const openWords = [count('artist') && plural(count('artist'), 'artist'), count('venue') && plural(count('venue'), 'venue'), count('group') && plural(count('group'), 'group')].filter(Boolean).join(', ')
  const known = rest.filter((row) => { const mode = canonicalEntity(state.entities, row.kind, row.ref)?.resolution?.mode; return mode === 'existing' }).length
  const suggested = open.filter((row) => state.entities.get(entityKey(row.kind, row.ref))?.suggestion).length
  // Those Spotify has a profile of the same name for are left out: they have something better to choose.
  const remaining = remainingWithoutSpotify(state.manifest, state.entities, state.resolved).filter((ref) => open.some((row) => row.kind === 'artist' && row.ref === ref) && !sameNameOnSpotify(queue, state.manifest.artists.find((entry) => entry.ref === ref)!.name).length)
  const waiting = status.used >= status.cap && !status.unavailable
  const row = (item: Row) => <EntityRow key={entityKey(item.kind, item.ref)} row={item} state={state} ctx={ctx} queue={queue} onChange={onChange} />

  return (
    <div className="import-step">
      <p className="transfer-muted" role="status">
        {open.length ? `${openWords} to decide.` : 'Everything is decided.'}
        {rest.length > 0 && known > 0 && (known === rest.length ? ` The other ${known} ${known === 1 ? 'is' : 'are'} already in Show Tracker.` : ` ${known} ${known === 1 ? 'is' : 'are'} already in Show Tracker.`)}
      </p>
      {(status.unavailable || status.pausedUntil !== null) && (
        <p className="transfer-muted" role="status">{status.unavailable ? 'Spotify cannot be searched right now. An artist can be linked later in Artist Management.' : `Spotify is busy. Searching goes on in ${queue.secondsUntilResume()} seconds.`}</p>
      )}
      {listed.length > 0 && <ul className="import-rows">{listed.map(row)}</ul>}
      {(suggested > 1 || remaining.length > 1 || waiting) && (
        <div className="transfer-actions">
          {suggested > 1 && <Button variant="outline" size="sm" onClick={() => onChange(acceptSuggestions)}>Use the {suggested} matches by name</Button>}
          {remaining.length > 1 && <Button variant="ghost" size="sm" onClick={() => onChange((now) => createWithoutSpotify(now, remaining))}>Create the other {remaining.length} without Spotify</Button>}
          {waiting && <Button variant="ghost" size="sm" onClick={() => queue.allowMore()}>Search Spotify for {SUGGESTION_LIMITS.more} more</Button>}
        </div>
      )}
      {rest.length > 0 && <Disclosure title={`${listed.length ? 'The others' : 'All of them'} (${rest.length})`}><ul className="import-rows">{rest.map(row)}</ul></Disclosure>}
    </div>
  )
}

const spotifyResults = (queue: SuggestionQueue, name: string): SpotifyCandidate[] => { const answer = queue.read(name); return answer.status === 'ready' ? answer.candidates : [] }
const sameNameOnSpotify = (queue: SuggestionQueue, name: string) => spotifyResults(queue, name).filter((candidate) => nameKey(candidate.name) === nameKey(name))

const facts = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(', ')

function recordOffer(kind: EntityKind, ref: string, record: AnyCandidate): Offer {
  const words = kind === 'artist' ? { title: (record as ExistingArtist).artist_name, detail: (record as ExistingArtist).disambiguation, image: (record as ExistingArtist).image_url }
    : kind === 'venue' ? { title: (record as ExistingVenue).name, detail: placeLabel(record as ExistingVenue) }
    : { title: (record as ExistingGroup).name, detail: (record as ExistingGroup).stats ? plural((record as ExistingGroup).stats!.count, 'show') : null }
  return { ...words, key: record.id, detail: facts(['In Show Tracker', words.detail, REASON[record.reason]]), choose: (state) => pickRecord(state, kind, ref, record) }
}

function spotifyOffer(ref: string, candidate: SpotifyCandidate, taken: string | null): Offer {
  const held = candidate.show_tracker
  if (held) {
    const record = { id: held.id, artist_name: held.artist_name, disambiguation: null, spotify_id: candidate.id, slug: null, image_url: candidate.image_url, reason: 'picked' as const }
    return { key: candidate.id, title: held.artist_name, detail: 'In Show Tracker', image: candidate.image_url, choose: (state) => pickRecord(state, 'artist', ref, record) }
  }
  return {
    key: candidate.id, title: candidate.name, image: candidate.image_url,
    detail: facts([taken ? 'On Spotify, same as another artist of the package' : 'On Spotify', candidate.genres[0], typeof candidate.followers === 'number' && `${candidate.followers.toLocaleString('en-US')} followers`]),
    choose: (state) => decide(state, 'artist', ref, taken ? { mode: 'same', ref: taken } : { mode: 'spotify', spotify_id: candidate.id, name: candidate.name, image_url: candidate.image_url }),
  }
}

/** What a decided entry will be, in a few words. */
function answerWords(state: ReviewState, ctx: ReviewContext, row: Row): string {
  const { resolution } = state.entities.get(entityKey(row.kind, row.ref))!
  if (!resolution) return ''
  if (resolution.mode === 'unlinked') return 'Name only, no artist page'
  if (resolution.mode === 'none') return 'No group'
  if (resolution.mode === 'same') return `The same as ${nameOf(state.manifest, row.kind, resolution.ref)}`
  if (resolution.mode === 'spotify') return facts(['New, with Spotify', nameKey(resolution.name) !== nameKey(row.name) && resolution.name])
  if (resolution.mode === 'new') {
    if (row.kind === 'artist') return resolution.spotify ? 'New, with Spotify' : 'New, without Spotify'
    if (row.kind === 'group') return 'New group'
    const venue = venueFields(state.manifest, row.ref)
    return facts(['New', placeLabel(venue), zoneName(new Date(), venue.time_zone || null)])
  }
  const list: readonly AnyCandidate[] = row.kind === 'artist' ? ctx.resolved.artists[row.ref]?.candidates ?? [] : (row.kind === 'venue' ? ctx.resolved.venues : ctx.resolved.groups)[row.ref] ?? []
  const record = list.find(({ id }) => id === resolution.id)
  if (!record) return 'In Show Tracker'
  const { title } = recordOffer(row.kind, row.ref, record)
  return facts(['In Show Tracker', nameKey(title) !== nameKey(row.name) && title, row.kind === 'venue' && placeLabel(record as ExistingVenue)])
}

const nameOf = (manifest: ImportManifest, kind: EntityKind, ref: string) =>
  ((kind === 'artist' ? manifest.artists : kind === 'venue' ? manifest.venues : manifest.groups ?? []) as ReadonlyArray<{ ref: string; name: string }>).find((entry) => entry.ref === ref)?.name ?? ref

function EntityRow({ row, state, ctx, queue, onChange }: { row: Row; state: ReviewState; ctx: ReviewContext; queue: SuggestionQueue; onChange: (change: (state: ReviewState) => ReviewState) => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const { kind, ref, name } = row
  const entry = state.entities.get(entityKey(kind, ref))!
  const decided = Boolean(canonicalEntity(state.entities, kind, ref))
  const question = openZone(state, row)
  const source = kind === 'artist' ? state.manifest.artists.find((artist) => artist.ref === ref) : undefined
  const input = kind === 'group' ? groupInput(ctx, ref, false) : null
  const analysis = input && analyzeGroup(input)
  const records: readonly AnyCandidate[] = kind === 'artist' ? ctx.resolved.artists[ref]?.candidates ?? [] : kind === 'venue' ? ctx.resolved.venues[ref] ?? [] : applicableGroups(input!, ctx.resolved.groups[ref] ?? [])
  const twins = packageTwins(state.manifest, kind, ref)
  const taken = (spotifyId: string) => spotifyChoiceConflict(state.manifest, state.entities, ref, spotifyId)

  const set = (resolution: Resolution) => (now: ReviewState) => decide(now, kind, ref, resolution)
  const choose = (change: (now: ReviewState) => ReviewState) => { setOpen(false); setEditing(false); onChange(change) }
  const heldIds = new Set(records.map((record) => record.id))
  const profiles = kind === 'artist' ? spotifyResults(queue, name).filter((candidate) => !candidate.show_tracker || !heldIds.has(candidate.show_tracker.id)) : []
  const offers: Offer[] = [
    ...records.map((record) => recordOffer(kind, ref, record)),
    ...twins.map((twin): Offer => ({ key: `same:${twin}`, title: `The same as ${nameOf(state.manifest, kind, twin)}`, detail: 'Another entry of this package', choose: set({ mode: 'same', ref: twin }) })),
    ...profiles.map((candidate) => spotifyOffer(ref, candidate, taken(candidate.id))),
  ]
  // One clear candidate gets a button of its own; it is still pressed by a person.
  const same = kind === 'artist' ? sameNameOnSpotify(queue, name) : []
  const suggestion = entry.suggestion?.mode === 'existing' ? entry.suggestion.id : entry.suggestion?.mode === 'same' ? `same:${entry.suggestion.ref}` : null
  const best = suggestion ? offers.find(({ key }) => key === suggestion) : records.length === 0 && same.length === 1 ? offers.find(({ key }) => key === same[0].id) : undefined
  const searching = kind === 'artist' && ['queued', 'loading'].includes(queue.read(name).status)
  const spotify = kind === 'artist' ? ctx.resolved.artists[ref]?.spotify : null
  const words = decided ? answerWords(state, ctx, row)
    : best ? best.detail
    : kind === 'group' ? analysis!.qualifies ? groupProposalNote(analysis!).replace(/^Proposed: /, '') : 'A group with this name exists'
    : records.length ? `${plural(records.length, kind === 'venue' ? 'similar venue' : 'artist')} in Show Tracker`
    : source?.spotify_id ? spotify?.state === 'missing' ? 'Spotify does not have the profile of the package' : 'The Spotify profile could not be checked'
    : searching ? 'Searching Spotify…' : same.length > 1 ? `${same.length} on Spotify have this name` : profiles.length ? 'Not in Show Tracker, similar names on Spotify' : 'Not in Show Tracker'
  const image = kind !== 'artist' ? null : entry.resolution?.mode === 'spotify' ? entry.resolution.image_url
    : entry.resolution?.mode === 'existing' ? (records.find((record) => record.id === (entry.resolution as { id: string }).id) as ExistingArtist | undefined)?.image_url ?? null : best?.image ?? null

  return (
    <li className="import-row-wrap" data-open={decided && !question ? undefined : ''}>
      <div className="import-row">
        <Thumb kind={kind} image={image} />
        <div className="import-row-text"><strong>{name}</strong><small data-need={!decided && !best && !searching ? '' : undefined}>{words}</small></div>
        {best && !decided && !open && <Button variant="outline" size="sm" aria-label={`Use ${best.title} for ${name}`} onClick={() => choose(best.choose)}>Use</Button>}
        {best && !decided && !open
          ? <IconButton variant="ghost" label={`Other choices for ${name}`} aria-expanded={false} onClick={() => setOpen(true)}><MoreHorizontal /></IconButton>
          : <Button variant={decided && !open ? 'ghost' : 'outline'} size="sm" aria-expanded={open} aria-controls={`${id}-choices`} aria-label={`${open ? 'Close the choices' : decided ? 'Change the choice' : 'Choose'} for ${name}`} onClick={() => { setOpen(!open); setEditing(false) }}>{open ? 'Close' : decided ? 'Change' : 'Choose'}</Button>}
      </div>
      {question && !open && <ZoneCheck name={name} city={effectiveVenue(state, ref).city} question={question} onChoose={choose} onEdit={() => { setEditing(true); setOpen(true) }} />}
      {open && (
        <div id={`${id}-choices`} role="group" aria-label={`Choices for ${name}`} className="import-choices">
          {analysis && !analysis.qualifies && <p className="transfer-muted">{groupNoneNote(analysis)}</p>}
          {offers.map((offer) => (
            <button key={offer.key} type="button" className="import-offer" onClick={() => choose(offer.choose)}>
              <Thumb kind={kind} image={offer.image ?? null} /><span><strong>{offer.title}</strong><small>{offer.detail}</small></span>
            </button>
          ))}
          {kind === 'group' && (
            <div className="transfer-actions">
              {analysis!.qualifies && <Button variant="outline" size="sm" onClick={() => choose(set({ mode: 'new' }))}>New group</Button>}
              <Button variant="outline" size="sm" onClick={() => choose(set({ mode: 'none' }))}>No group</Button>
            </div>
          )}
          {kind === 'artist' && <ArtistChoices row={row} ctx={ctx} queue={queue} packageProfile={Boolean(source?.spotify_id) && spotify?.state !== 'missing'} onChoose={choose} />}
          {kind === 'venue' && <VenueChoices row={row} state={state} ctx={ctx} queue={queue} start={editing ? 'new' : 'choose'} onChoose={choose} />}
        </div>
      )}
    </li>
  )
}

/** The clock of a venue that was decided: nothing is read in a zone that is unknown or does not fit until somebody says so. */
function ZoneCheck({ name, city, question, onChoose, onEdit }: { name: string; city: string; question: ZoneQuestion; onChoose: (change: (state: ReviewState) => ReviewState) => void; onEdit: () => void }) {
  const { text, keep } = zoneWords(question, city)
  return (
    <div role="group" aria-label={`Time zone of ${name}`} className="import-choices">
      <p className="transfer-muted">{text}</p>
      <div className="transfer-actions">
        {!question.existing && question.others.map((zone) => <Button key={zone} variant="outline" size="sm" onClick={() => onChoose((now) => takeZone(now, question.ref, zone))}>Use {zoneName(new Date(), zone)}</Button>)}
        <Button variant="outline" size="sm" onClick={() => onChoose((now) => confirmZone(now, question.ref, question.zone))}>{keep}</Button>
        {!question.existing && <Button variant="ghost" size="sm" onClick={onEdit}>Another time zone</Button>}
      </div>
    </div>
  )
}

function Thumb({ kind, image }: { kind: EntityKind; image: string | null }): ReactNode {
  if (kind === 'artist') return <ArtistThumb imageUrl={image} />
  const Icon = kind === 'venue' ? MapPin : Users
  return <span className="show-editor-thumb" aria-hidden="true"><Icon /></span>
}

function ArtistChoices({ row, ctx, queue, packageProfile, onChoose }: { row: Row; ctx: ReviewContext; queue: SuggestionQueue; packageProfile: boolean; onChoose: (change: (state: ReviewState) => ReviewState) => void }) {
  const [searching, setSearching] = useState(false)
  const { lookups, notes } = useReviewLookups(ctx, queue)
  const set = (resolution: Resolution) => onChoose((now) => decide(now, 'artist', row.ref, resolution))
  if (searching) {
    return <ArtistSearch lookups={lookups} start={row.name} choose="Use" onDone={() => setSearching(false)} onChoose={(artist) => {
      const own = packageRef(artist.id)
      const noted = own ? notes.artists.get(own) : undefined
      if (noted) {
        return onChoose((now) => {
          const next = decide(now, 'artist', row.ref, noted.spotify ? { mode: 'spotify', spotify_id: noted.spotify.id, name: noted.spotify.name, image_url: noted.spotify.image } : { mode: 'new', spotify: false })
          return noted.note ? { ...next, manifest: { ...next.manifest, artists: next.manifest.artists.map((entry) => (entry.ref === row.ref ? { ...entry, disambiguation: noted.note } : entry)) } } : next
        })
      }
      if (own) return own === row.ref ? set({ mode: 'new', spotify: false }) : set({ mode: 'same', ref: own })
      const record = notes.knownArtists.get(artist.id!)
      if (record) onChoose((now) => pickRecord(now, 'artist', row.ref, { ...record, reason: 'picked' }))
    }} />
  }
  return (
    <div className="transfer-actions">
      {packageProfile && <Button variant="outline" size="sm" onClick={() => set({ mode: 'new', spotify: true })}>New, with the package&apos;s Spotify profile</Button>}
      <Button variant="outline" size="sm" onClick={() => set({ mode: 'new', spotify: false })}>New, without Spotify</Button>
      <Button variant="outline" size="sm" onClick={() => set({ mode: 'unlinked' })}>Name only</Button>
      <Button variant="ghost" size="sm" onClick={() => setSearching(true)}>Search</Button>
    </div>
  )
}

function VenueChoices({ row, state, ctx, queue, start, onChoose }: { row: Row; state: ReviewState; ctx: ReviewContext; queue: SuggestionQueue; start: 'choose' | 'new'; onChoose: (change: (state: ReviewState) => ReviewState) => void }) {
  const id = useId()
  const [mode, setMode] = useState<'choose' | 'search' | 'new'>(start)
  const [fields, setFields] = useState<NewVenue>(() => venueFields(state.manifest, row.ref))
  const [typed, setTyped] = useState<VenueChoice>({ kind: 'text', id: null, name: row.name, city: fields.city })
  const { lookups, notes } = useReviewLookups(ctx, queue)
  const asNew = (venue: NewVenue) => onChoose((now) => {
    const other_names = now.manifest.venues.find((entry) => entry.ref === row.ref)?.other_names
    const next = decide({ ...now, manifest: { ...now.manifest, venues: now.manifest.venues.map((entry) => (entry.ref === row.ref ? { ref: row.ref, ...packageVenue(venue), ...(other_names ? { other_names } : {}) } : entry)) } }, 'venue', row.ref, { mode: 'new' })
    // A zone that was changed in the form was chosen; one that only stood there is still asked about.
    return venue.time_zone && venue.time_zone !== venueFields(now.manifest, row.ref).time_zone ? confirmZone(next, row.ref, venue.time_zone) : next
  })
  if (mode === 'new') return <NewVenueFields id={id} named venue={fields} onChange={setFields} onCancel={() => setMode('choose')} onAdd={async () => asNew({ ...fields, name: fields.name.trim(), city: fields.city.trim(), region: fields.region.trim(), address: fields.address.trim() })} />
  if (mode === 'search') {
    return (
      <VenuePicker value={typed} lookups={lookups} onChange={(venue) => {
        if (venue.kind === 'text') return setTyped(venue)
        const own = packageRef(venue.id)
        const noted = own ? notes.venues.get(own) : undefined
        if (noted) return asNew(noted)
        if (own) return onChoose((now) => decide(now, 'venue', row.ref, own === row.ref ? { mode: 'new' } : { mode: 'same', ref: own }))
        const record = notes.knownVenues.get(venue.id!)
        if (record) onChoose((now) => pickRecord(now, 'venue', row.ref, { ...record, reason: 'picked' }))
      }} />
    )
  }
  return (
    <div className="transfer-actions">
      <Button variant="outline" size="sm" onClick={() => setMode('new')}>New venue</Button>
      <Button variant="ghost" size="sm" onClick={() => setMode('search')}>Search</Button>
    </div>
  )
}
