'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Bell, Check, MoreHorizontal, Plus } from 'lucide-react'
import { ArtistFinder } from '@/components/artists/ArtistFinder'
import { ArtistPicture } from '@/components/artists/ArtistPicture'
import { useFeature } from '@/components/features/FeatureVisibility'
import { GoalDialog, type GoalSeed } from '@/components/goals/GoalDialog'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { arrangeBucket, byLetter, nameList, nextShow, showsInOrder, timeOnList, type PageEarlier, type PageEntry, type SeenNight } from '@/lib/bucket-list-page'
import { shortDay, times } from '@/lib/entity-history'
import { failureText } from '@/lib/failure-text'
import { againYear, nearDay } from '@/lib/goal-words'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import { useRememberedIn } from '@/lib/page-memory'
import { showYear, appYear } from '@/lib/show-calendar'
import { showPath } from '@/lib/show-share'
import { formatDaysUntilShow } from '@/lib/time'
import { BucketSheet, ShowLine, type OpenedArtist, type RelatedGoal } from './BucketSheet'
import './bucket-list.css'

type State = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; entries: PageEntry[]; earlier: PageEarlier[]; goals: RelatedGoal[]; max: number; now: Date }

interface BucketAnswer { entries: PageEntry[]; earlier?: PageEarlier[]; goals?: RelatedGoal[]; max: number }
const readyState = (data: BucketAnswer): State => ({ phase: 'ready', entries: data.entries, earlier: data.earlier ?? [], goals: data.goals ?? [], max: data.max, now: new Date() })

/** From this many letters' worth of names, the A to Z list has a row of letters to jump by. */
const JUMP_FROM = 30
const SEEN_FIRST = 6

/**
 * The artist bucket list (FT-0140, D-19): the member's own, private list of artists to see, beside Goals. The next artist they are going to
 * see leads, then the others with a date, then those waiting for one, then the nights that were seen with their show. An entry completes by
 * itself once the member's confirmed attendance includes the artist after they listed them. Listing a seen artist again starts a new
 * listing and the earlier night stays under Seen (MIG-107). Alerts are per artist and off until switched on. Independent of tracking and
 * follows. An artist's name always opens their page; their picture opens everything that can be done about them here.
 */
export function BucketList() {
  const first = useFirstAnswer<BucketAnswer>('/api/bucket-list')
  const [state, setState] = useState<State>(() => (first ? readyState(first.data) : { phase: 'loading' }))
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<{ entry: string } | { night: string } | null>(null)
  const [removing, setRemoving] = useState<SeenNight | null>(null)
  const withGoals = useFeature('goals')
  const [goalFor, setGoalFor] = useState<GoalSeed | null>(null)
  const memory = useReturnMemory('bucket-list')
  const [allDated, setAllDated] = useRememberedIn(memory, 'dated', false)
  const [everyone, setEveryone] = useRememberedIn(memory, 'everyone', false)
  const [allSeen, setAllSeen] = useRememberedIn(memory, 'seen', false)
  useReturnedScroll(memory, state.phase === 'ready')
  const wide = useMediaQuery('(min-width: 1000px)')
  const searchRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

  /** The night whose removal was asked about: its picture gets the keyboard back, or the search once the night is gone. */
  const asked = useRef<string | null>(null)
  const section = useRef<HTMLElement>(null)

  const load = useCallback(async (quiet = false) => {
    try {
      const keep = answerKeeper('/api/bucket-list')
      const response = await fetch('/api/bucket-list', { headers: { 'Cache-Control': 'no-cache' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.entries)) throw new Error('load')
      if (keep(data) || !quiet) setState(readyState(data))
    } catch {
      if (quiet) showToast({ title: 'Your bucket list could not be refreshed', description: 'What you see may be out of date. Check your connection and reload the page.', type: 'error' })
      else setState({ phase: 'error' })
    }
  }, [showToast])
  // What came with the page is not read again; what was kept from the last visit is, behind the page.
  const given = first?.current === true
  const keptBefore = first !== null
  useEffect(() => { if (!given) queueMicrotask(() => void load(keptBefore)) }, [load, given, keptBefore])

  const call = async (url: string, init: RequestInit, failure: string) => {
    if (busy) return false
    setBusy(true); setProblem('')
    try {
      const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } })
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || failure)
      await load(true)
      return true
    } catch (error) {
      const text = failureText(error, failure)
      setProblem(text); showToast({ title: 'Bucket list', description: text, type: 'error', duration: 5000 })
      return false
    } finally { setBusy(false) }
  }
  const add = async (artist: { id: string | null; artist_name: string }, again: boolean) => {
    if (!await call('/api/bucket-list', { method: 'POST', body: JSON.stringify({ artist_id: artist.id }) }, 'Could not add the artist.')) return
    setTyped(''); setOpened(null)
    showToast(again
      ? { title: `${artist.artist_name} is back on your list`, description: 'The night you saw them stays under Seen.', type: 'success', duration: 4500 }
      : { title: 'Added to your bucket list', description: artist.artist_name, type: 'success', duration: 3500 })
  }
  const setAlerts = async (entry: PageEntry, alerts: boolean) => {
    if (await call(`/api/bucket-list/${entry.artist_id}`, { method: 'PATCH', body: JSON.stringify({ alerts }) }, 'Could not change the alert.')) {
      showToast({ title: alerts ? 'Alerts on' : 'Alerts off', description: alerts ? `You will hear when a new show lists ${entry.artist_name}.` : entry.artist_name, type: 'success', duration: 3500 })
    }
  }
  const remove = async (entry: PageEntry) => {
    if (await call(`/api/bucket-list/${entry.artist_id}`, { method: 'DELETE' }, 'Could not remove the artist.')) {
      setOpened(null)
      showToast({ title: 'Removed from your bucket list', description: entry.artist_name, type: 'success', duration: 8000, action: { label: 'Undo', onPress: () => void putBack(entry) } })
      searchRef.current?.focus({ preventScroll: true })
    }
  }
  /** Undo: the same entry again, with the day it was listed and its alert (DR-472). */
  const putBack = async (entry: PageEntry) => {
    if (await call('/api/bucket-list', { method: 'POST', body: JSON.stringify({ artist_id: entry.artist_id, alerts: entry.alerts, listed_at: entry.created_at }) }, 'Could not put the artist back.')) {
      showToast({ title: `${entry.artist_name} is back on your list`, type: 'success', duration: 3500 })
    }
  }
  const removeNight = async (night: SeenNight) => {
    if (await call(night.history ? `/api/bucket-list/history/${night.history}` : `/api/bucket-list/${night.artist_id}`, { method: 'DELETE' }, 'Could not remove the night.')) {
      setRemoving(null)
      showToast({ title: 'Removed from Seen', description: `${night.artist_name}, ${shortDay(night.show)}`, type: 'success', duration: 3500 })
    }
  }

  if (state.phase === 'loading') return <section className="bucket-list" aria-label="Your bucket list"><Skeleton className="h-11 w-full" /><Skeleton className="h-64 w-full" /><Skeleton className="h-40 w-full" /></section>
  if (state.phase === 'error') return <section className="bucket-list" aria-label="Your bucket list"><ErrorState title="Could not load your bucket list" description="Check your connection and try again." onRetry={() => { setState({ phase: 'loading' }); void load() }} /></section>

  const { entries, earlier, max, now } = state
  const goals = withGoals ? state.goals : []
  const page = arrangeBucket(entries, earlier, now)
  const { open, dated, waiting, seen, fresh } = page
  const [lead, ...others] = dated
  const openIds = new Set(open.map((entry) => entry.artist_id)), seenIds = new Set(seen.map((night) => night.artist_id))
  const full = entries.length >= max
  const listGoal = goals.filter((goal) => goal.kind === 'bucket_list').sort((a, b) => b.current / b.target - a.current / a.target)[0]
  const room = wide ? 16 : 12, datedRoom = wide ? 12 : 8
  const older = seen.filter((night) => !fresh.includes(night))
  const current: OpenedArtist | null = !opened ? null
    : 'entry' in opened ? (() => { const entry = open.find((item) => item.artist_id === opened.entry); return entry ? { entry } : null })()
      : (() => { const night = seen.find((item) => item.key === opened.night); return night ? { night } : null })()
  const currentId = (current?.entry ?? current?.night)?.artist_id

  const picture = (entry: PageEntry, className = 'bucket-picture', eager = false, small = false) => (
    <button type="button" className={className} aria-label={`Options for ${entry.artist_name}${entry.alerts ? ', alerts on' : ''}`} onClick={() => setOpened({ entry: entry.artist_id })}>
      <ArtistPicture id={entry.artist_id} name={entry.artist_name} src={entry.image_url} eager={eager} small={small} />
      {entry.alerts && !small && <span className="bucket-bell"><Bell aria-hidden="true" /></span>}
    </button>
  )
  const name = (artist: { artist_id: string; artist_name: string }) => <Link className="bucket-artist" href={`/artists/${artist.artist_id}`}>{artist.artist_name}</Link>
  const before = (entry: PageEntry) => (entry.times_before > 0 ? <p className="bucket-note">Seen {times(entry.times_before)} before</p> : null)
  const heading = (text: string, count: number, extra?: ReactNode) => <div className="bucket-head"><h2>{text} <span>{count}</span></h2>{extra}</div>
  /** What the search offers for an artist it finds; null is the Add button, which also lists a seen artist again. */
  const found = (id: string) => (openIds.has(id)
    ? <Button type="button" size="sm" variant="ghost" onClick={() => setOpened({ entry: id })}><Check aria-hidden="true" />On your list</Button>
    : full && !entries.some((entry) => entry.artist_id === id) ? 'Your list is full' : null)

  return (
    <section ref={section} className="bucket-list" aria-label="Your bucket list" aria-busy={busy || undefined}>
      <ArtistFinder ref={searchRef} label="Find or add an artist" placeholder="Find or add an artist" value={typed} onValueChange={setTyped} action="Add" note={found}
        onPick={(artist) => void add(artist, artist.id !== null && seenIds.has(artist.id))} />
      {full && <p className="bucket-note">Your list is full ({entries.length} artists). Remove one to add another.</p>}
      {problem && <p role="alert" className="bucket-problem">{problem}</p>}

      {entries.length + seen.length === 0 && (
        <div className="bucket-first">
          <div className="bucket-fan" aria-hidden="true"><span /><span /><span><Plus /></span><span /><span /></div>
          <h2>Who do you have to see live?</h2>
          <p>Search for them above, or use “Add to bucket list” on an artist’s page. When you’re at a show with them, they move to Seen. Only you see this list.</p>
        </div>
      )}

      {fresh.length > 0 && (
        <section className="bucket-saw motion-arrive" aria-label="You saw them">
          <ProfilePoster show={fresh[0].show} sizes="(min-width: 760px) 190px, 116px" eager />
          <div>
            <p className="bucket-saw-label">You saw them</p>
            <h2>{fresh.length === 1 ? name(fresh[0]) : nameList(fresh.map((night) => night.artist_name))}</h2>
            <p><Link href={showPath(fresh[0].show)}>{[fresh[0].show.venue, shortDay(fresh[0].show)].filter(Boolean).join(', ')}</Link>.{fresh.length === 1 && ` They were on your list for ${timeOnList(fresh[0].listed_at, fresh[0].show.date_time)}.`}</p>
            {fresh.length > 1 && <div className="bucket-saw-faces">{fresh.map((night) => (
              <button key={night.key} type="button" aria-label={`Options for ${night.artist_name}`} onClick={() => setOpened({ night: night.key })}><ArtistPicture id={night.artist_id} name={night.artist_name} src={night.image_url} small /></button>
            ))}</div>}
          </div>
          {fresh.length === 1 && <IconButton className="bucket-more" label={`Options for ${fresh[0].artist_name}`} size="icon" variant="ghost" onClick={() => setOpened({ night: fresh[0].key })}><MoreHorizontal aria-hidden="true" /></IconButton>}
        </section>
      )}

      {entries.length + seen.length > 0 && heading('Still to see', open.length, listGoal && <Link className="bucket-goal" href="/profile/goals">Goal: {listGoal.current} of {listGoal.target} from this list</Link>)}
      {seen.length > 0 && open.length === 0 && <p className="bucket-note">You have seen everyone on your list.</p>}

      {lead && (
        <div className="bucket-lead motion-arrive">
          {picture(lead, 'bucket-picture', true)}
          <div>
            <p className="bucket-when">{formatDaysUntilShow(nextShow(lead)!.date_time, now, nextShow(lead)!.venue_time_zone)}</p>
            <div className="bucket-lead-name"><h3>{name(lead)}</h3>
              <IconButton label={`More options for ${lead.artist_name}`} size="icon" variant="ghost" onClick={() => setOpened({ entry: lead.artist_id })}><MoreHorizontal aria-hidden="true" /></IconButton></div>
            {showsInOrder(lead).map((show) => <ShowLine key={show.id} show={show} now={now} />)}
            {before(lead)}
          </div>
          <Link className="bucket-lead-poster" href={showPath(nextShow(lead)!)} tabIndex={-1} aria-hidden="true"><ProfilePoster show={nextShow(lead)!} sizes="(min-width: 1000px) 260px, 1px" /></Link>
        </div>
      )}
      {others.length > 0 && (
        <ul className="bucket-dated motion-arrive">
          {(allDated ? others : others.slice(0, datedRoom)).map((entry) => {
            const show = nextShow(entry)!, more = entry.upcoming_total - 1
            return (
              <li key={entry.artist_id}>
                {picture(entry)}
                <h3>{name(entry)}</h3>
                <Link className="bucket-next" href={showPath(show)}>
                  <span>{nearDay({ date_time: show.date_time, time_zone: show.venue_time_zone }, now)}{show.going ? <>, <em>going</em></> : show.maybe ? ', maybe' : ''}</span>
                  <small>{show.venue}</small>
                </Link>
                {more > 0 && <p className="bucket-note">{more} more {more === 1 ? 'date' : 'dates'}</p>}
                {before(entry)}
              </li>
            )
          })}
        </ul>
      )}
      {others.length > datedRoom && !allDated && <Button type="button" variant="outline" className="w-fit" onClick={() => setAllDated(true)}>All {dated.length} with a date</Button>}

      {waiting.length > 0 && <>
        {dated.length > 0 ? heading('Waiting for a date', waiting.length) : <p className="bucket-note">None of them has a date yet.</p>}
        {everyone ? <Alphabet entries={waiting} picture={(entry) => picture(entry, 'bucket-face', false, true)} name={name} /> : (
          <ul className="bucket-waiting motion-arrive">{waiting.slice(0, room).map((entry) => <li key={entry.artist_id}>{picture(entry)}{name(entry)}</li>)}</ul>
        )}
        {(waiting.length > room || everyone) && <Button type="button" variant="outline" className="w-fit" onClick={() => setEveryone(!everyone)}>{everyone ? 'Show the newest' : `All ${waiting.length}, A to Z`}</Button>}
      </>}

      {older.length > 0 && <>
        {heading('Seen', seen.length)}
        <ul className="bucket-seen motion-arrive">
          {(allSeen ? older : older.slice(0, SEEN_FIRST)).map((night) => (
            <li key={night.key}>
              <button type="button" className="bucket-picture" data-night={night.key} aria-label={`Options for ${night.artist_name}, seen ${shortDay(night.show)}`} onClick={() => setOpened({ night: night.key })}><ProfilePoster show={night.show} sizes="80px" /></button>
              <div>
                <h3>{name(night)}</h3>
                <p className="bucket-note"><Link href={showPath(night.show)}>{[shortDay(night.show), night.show.venue].filter(Boolean).join(', ')}</Link></p>
                <p className="bucket-note"><Check aria-hidden="true" /> On your list for {timeOnList(night.listed_at, night.show.date_time)}</p>
              </div>
            </li>
          ))}
        </ul>
        {older.length > SEEN_FIRST && !allSeen && <Button type="button" variant="outline" className="w-fit" onClick={() => setAllSeen(true)}>Show all {seen.length}</Button>}
      </>}
      {entries.length + seen.length > 0 && <p className="bucket-note">Only you can see this list. An artist moves to Seen once you attend a show with them.</p>}

      <BucketSheet opened={current} busy={busy} now={now} listed={currentId !== undefined && openIds.has(currentId)}
        goal={goals.find((goal) => goal.kind === 'artist' && goal.artist_id === currentId) ?? null}
        onClose={() => setOpened(null)} onAlerts={(entry, alerts) => void setAlerts(entry, alerts)}
        onAgain={(night) => void add({ id: night.artist_id, artist_name: night.artist_name }, true)}
        onGoal={withGoals ? (entry) => { setOpened(null); 
          const show = nextShow(entry) // the year they play next, or the one there is still time in
          setGoalFor({ artist: { id: entry.artist_id, spotify_id: null, artist_name: entry.artist_name, disambiguation: null, image_url: entry.image_url }, year: show ? showYear(show.date_time, show.venue_time_zone) : againYear(now) })
        } : undefined}
        onRemove={(item) => { if (item.entry) void remove(item.entry); else { asked.current = item.night.key; setOpened(null); setRemoving(item.night) } }} />
      <GoalDialog open={goalFor !== null} onOpenChange={(next) => { if (!next) setGoalFor(null) }} year={appYear(now)} seed={goalFor}
        onCreated={() => { showToast({ title: 'Goal added', description: goalFor?.artist?.artist_name, type: 'success', duration: 3500 }); void load(true) }} />
      <ConfirmDialog open={removing !== null} onOpenChange={(next) => { if (!next) setRemoving(null) }} title="Remove this night from Seen?"
        description={removing ? <><strong>{removing.artist_name}</strong>, {shortDay(removing.show)}, leaves your list. A goal about your bucket list that counted it can go down. Your attendance is not affected.</> : ''}
        confirmLabel="Remove from Seen" loadingLabel="Removing…" loading={busy} onConfirm={() => { if (removing) void removeNight(removing) }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const night = section.current?.querySelector<HTMLElement>(`[data-night="${asked.current}"]`)
          ;(night ?? searchRef.current)?.focus({ preventScroll: true })
        }} />
    </section>
  )
}

/** Everyone waiting for a date by name, with the letters to jump by once the list is long. */
function Alphabet({ entries, picture, name }: { entries: PageEntry[]; picture: (entry: PageEntry) => ReactNode; name: (entry: PageEntry) => ReactNode }) {
  const groups = byLetter(entries)
  const id = (letter: string) => `bucket-letter-${letter === '#' ? 'other' : letter}`
  return (
    <>
      {entries.length >= JUMP_FROM && groups.length > 1 && (
        <nav className="bucket-letters" aria-label="Jump to a letter">
          {groups.map(({ letter }) => <button key={letter} type="button" aria-label={letter === '#' ? 'Other names' : letter} onClick={() => {
            const target = document.getElementById(id(letter))
            target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true })
          }}>{letter}</button>)}
        </nav>
      )}
      <div className="bucket-alphabet motion-arrive">
        {groups.map(({ letter, entries: list }) => (
          <section key={letter} aria-labelledby={id(letter)}>
            <h3 id={id(letter)} tabIndex={-1}>{letter}</h3>
            <ul>{list.map((entry) => <li key={entry.artist_id}>{picture(entry)}{name(entry)}{entry.alerts && <Bell aria-hidden="true" />}</li>)}</ul>
          </section>
        ))}
      </div>
    </>
  )
}
