'use client'

import { BadgesLoading } from '@/components/PageLoading'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ReturningPage } from '@/components/ReturningPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { AchievementDetail, type DetailSubject } from '@/components/achievements/AchievementDetail'
import { AchievementReveal, fadeReveal } from '@/components/achievements/AchievementReveal'
import { Cabinet } from '@/components/achievements/Cabinet'
import { CollectionHeader } from '@/components/achievements/CollectionHeader'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ErrorState } from '@/components/ui/state-panel'
import { drawerOf, placeCounts, revealOrder, secretGroups, yearDrawers, type StatusFilter } from '@/lib/achievements/cabinet'
import { CATEGORY_ORDER, DEFINITIONS } from '@/lib/achievements/catalogue'
import { saveRevealed, subscribeNewAwards } from '@/lib/achievements/client'
import { closestToEarning, type Award, type CollectionTotals, type ConceptView } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'
import type { QualifyingRecords } from '@/lib/achievements/qualifying'
import { isModalBusy } from '@/lib/modal-busy'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { useRememberedIn } from '@/lib/page-memory'
import '@/components/achievements/achievements.css'
import '@/components/achievements/cabinet.css'

interface Profile {
  display_name: string
}

interface BadgesPayload {
  totals: CollectionTotals
  recent: Award[]
  concepts: ConceptView[]
  secrets: { earned: Award[]; hidden: number }
  awards: Award[]
  evidence: EvidenceLabels
  qualifying: QualifyingRecords
  newIds: string[]
}

const BADGES_URL = '/api/badges'

const ARRANGE = [{ value: 'kind', label: 'By kind' }, { value: 'year', label: 'By year' }] as const

/**
 * Badges (FT-0186, V2.2): the member's medals in a cabinet. A compact header (four measures, the medal earned last, the one
 * nearest to being earned), then a drawer for each category or each year. Search and the Earned / Locked filter work on the
 * drawers; undiscovered secrets are one anonymous count; nothing is a percentage of the catalogue.
 *
 * A new award waits (`newIds`) until its reveal has been seen here, wherever it was first announced. Several are revealed one
 * after the other, never over one another or over another dialog.
 */
export default function BadgesPage() {
  return <ReturningPage pageKey="badges"><BadgesCabinet /></ReturningPage>
}

function BadgesCabinet() {
  const drawn = useOpensDrawn()
  const first = useFirstAnswer<BadgesPayload>(BADGES_URL)
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [data, setData] = useState<BadgesPayload | null>(first?.data ?? null)
  const [loadError, setLoadError] = useState(false)
  // Coming back with Back from a show or an artist finds the cabinet as it was left.
  const memory = useReturnMemory('badges')
  const [by, setBy] = useRememberedIn<'kind' | 'year'>(memory, 'by', 'kind')
  const [query, setQuery] = useRememberedIn(memory, 'query', '')
  const [status, setStatus] = useRememberedIn<StatusFilter>(memory, 'status', 'all')
  const [open, setOpen] = useRememberedIn<string | null>(memory, 'open', CATEGORY_ORDER[0])
  /** A drawer another page linked to: brought into view once, when it is there. */
  const [linked, setLinked] = useState<string | null>(null)
  const [subject, setSubject] = useState<DetailSubject | null>(null)

  const [waiting, setWaiting] = useState<Award[]>([])
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(() => new Set(first?.data.newIds))
  const [arriving, setArriving] = useState<Award | null>(null)
  /** The reveal still stands over the page while the drawer of `arriving` is made ready. */
  const [covered, setCovered] = useState(false)
  const [left, setLeft] = useState(false)
  const [cleared, setCleared] = useState<string | null>(null)
  const [readBack, setReadBack] = useState<string | null>(null)
  const saved = useRef(new Set<string>())
  const asked = useRef<string | null>(null)

  const receive = useCallback((next: BadgesPayload) => {
      // A notification's "View" links here with ?achievement=<key>: it is revealed first if it is new, opened otherwise.
      const params = new URLSearchParams(window.location.search)
      const key = params.get('achievement')
      if (key) {
        asked.current = key
        params.delete('achievement')
      }
      // Recap links to a year's drawer with ?year=<year>.
      const year = params.get('year')
      if (year) {
        params.delete('year')
        if (yearDrawers(next.awards, '').some((drawer) => String(drawer.year) === year)) {
          setBy('year')
          setOpen(`year-${year}`)
          setLinked(`year-${year}`)
        }
      }
      if (key || year) window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`)
      const fresh = revealOrder(next.awards, next.newIds.filter((id) => !saved.current.has(id)), asked.current)
      setData(next)
      setNewIds((ids) => new Set([...ids, ...next.newIds]))
      // Awards recorded while the page is open join the end: the one on screen stays.
      setWaiting((queue) => (queue.length ? [...queue, ...fresh.filter((award) => !queue.some((other) => other.id === award.id))] : fresh))
      if (key && fresh[0]?.key !== key) setSubject(subjectForKey(next, key))
  }, [setBy, setOpen])

  const fetchBadges = useCallback(async (quiet = false) => {
    setLoadError(false)
    try {
      const keep = answerKeeper(BADGES_URL)
      const res = await fetch(BADGES_URL, { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load achievements')
      const next: BadgesPayload = await res.json()
      if (keep(next) || !quiet) receive(next)
    } catch (err) {
      console.error('Error fetching achievements:', err)
      if (!quiet) setLoadError(true)
    }
  }, [receive])

  // Loaded alongside the profile, not after it: the route verifies the session itself (P9-27). What came with the page, or was kept
  // from the last visit, is taken in before the first paint.
  const opening = useRef(first)
  useLayoutEffect(() => {
    const answer = opening.current
    opening.current = null
    if (answer) receive(answer.data)
    if (!answer?.current) queueMicrotask(() => void fetchBadges(answer !== null))
  }, [fetchBadges, receive])
  useEffect(() => subscribeNewAwards(() => {
    // The ones already seen before the member left the reveals are not brought back with the new one.
    if (left) setWaiting((queue) => queue.filter((award) => !saved.current.has(award.id)))
    setLeft(false)
    void fetchBadges()
  }), [fetchBadges, left])

  const shown = !!data && !!profile
  useReturnedScroll(memory, drawn && shown)
  useEffect(() => {
    if (!linked || !shown) return
    const drawer = document.querySelector<HTMLElement>(`[data-drawer="${linked}"]`)
    if (drawer && drawer.getBoundingClientRect().bottom > window.innerHeight) drawer.scrollIntoView({ block: 'start' })
  }, [linked, shown])

  // The next reveal waits for the detail, for a medal still falling into its place, and for any other dialog (the introduction).
  const ready = !!profile && !subject && !arriving && !left ? waiting[0]?.id ?? null : null
  useEffect(() => {
    if (!ready) return
    const timer = window.setInterval(() => {
      if (isModalBusy()) return
      window.clearInterval(timer)
      setCleared(ready)
    }, 120)
    return () => window.clearInterval(timer)
  }, [ready])
  const revealing = ready !== null && cleared === ready

  const markSeen = (awards: readonly Award[]) => {
    const ids = awards.map((award) => award.id).filter((id) => !saved.current.has(id))
    ids.forEach((id) => saved.current.add(id))
    saveRevealed(ids)
  }

  const next = useMemo(() => closestToEarning(data?.concepts ?? [], 1)[0] ?? null, [data])
  const statusOptions = useMemo(() => {
    const counts = placeCounts(data?.concepts ?? [])
    const option = (value: StatusFilter, label: string) => ({ value, label: <>{label} <span className="ach-count">{counts[value]}</span></> })
    return [option('all', 'All'), option('earned', 'Earned'), option('locked', 'Locked')]
  }, [data])
  // The order the detail steps through: the cabinet's own.
  const subjects = useMemo((): DetailSubject[] => (data ? [
    ...data.concepts.map((concept) => ({ kind: 'concept' as const, concept })),
    ...secretGroups(data.secrets.earned).map((awards) => ({ kind: 'secret' as const, awards })),
  ] : []), [data])

  if (profileFailed) return <ProfileLoadError page="Badges" onRetry={retryProfile} />

  if (!drawn || !profile) {
    return (
      <ProfileShell title="Badges">
        <BadgesLoading />
      </ProfileShell>
    )
  }

  const openAward = (award: Award, back = false) => {
    const own = data && subjectForAward(data, award)
    if (own) setSubject({ ...own, back })
  }
  const step = (delta: 1 | -1) => setSubject((current) => {
    if (!current) return current
    const at = subjects.findIndex((other) => idOf(other) === idOf(current))
    return subjects[(at + delta + subjects.length) % subjects.length]
  })
  const revealed = waiting[0] ?? null

  return (
    <ProfileShell title="Badges">
      {!data && !loadError && <BadgesLoading />}
      {loadError && !data && <ErrorState description="Your achievements could not be loaded." onRetry={fetchBadges} />}

      {data && (
        <div className="cab">
          <CollectionHeader
            totals={data.totals}
            latest={data.recent[0] ?? null}
            next={next}
            onLatest={() => openAward(data.recent[0])}
            onNext={() => next && setSubject({ kind: 'concept', concept: next.concept, select: next.artworkKey })}
          />

          <section className="cab-body" aria-label="All achievements">
            <div className="cab-tools" data-by={by}>
              <SegmentedControl options={ARRANGE} value={by} label="Arrange" onValueChange={(value) => {
                setBy(value)
                setOpen(value === 'kind' ? CATEGORY_ORDER[0] : `year-${yearDrawers(data.awards, '')[0]?.year ?? 'unknown'}`)
              }} />
              <SearchField value={query} onValueChange={setQuery} label="Search achievements" placeholder="Search badges" />
              {by === 'kind' && <SegmentedControl options={statusOptions} value={status} onValueChange={setStatus} label="Show" />}
            </div>
            <Cabinet
              by={by}
              query={query}
              status={by === 'kind' ? status : 'all'}
              concepts={data.concepts}
              secrets={data.secrets}
              awards={data.awards}
              newIds={newIds}
              open={open}
              onOpen={setOpen}
              onConcept={(concept, tier) => setSubject({ kind: 'concept', concept, select: tier })}
              onAward={openAward}
              arriving={arriving}
              onReady={() => fadeReveal().then(() => setCovered(false))}
              onArrived={(place) => {
                setArriving(null)
                setWaiting((queue) => queue.slice(1))
                if (waiting.length === 1) place?.focus({ preventScroll: true })
              }}
            />
          </section>
        </div>
      )}

      <AchievementDetail subject={subject} evidence={data?.evidence ?? {}} qualifying={data?.qualifying ?? {}} onStep={step} onClose={() => setSubject(null)} />
      <AchievementReveal
        award={revealed}
        open={revealing || covered}
        remaining={waiting.length - 1}
        still={readBack === revealed?.id}
        onSeen={() => markSeen(waiting.slice(0, 1))}
        onKeep={() => {
          markSeen(waiting.slice(0, 1))
          setBy('kind')
          setQuery('')
          setStatus('all')
          setOpen(drawerOf(revealed))
          setArriving(revealed)
          setCovered(true)
        }}
        onRead={() => {
          markSeen(waiting.slice(0, 1))
          setReadBack(revealed.id)
          openAward(revealed, true)
        }}
        onKeepAll={() => { markSeen(waiting); setLeft(true) }}
        onLeave={() => { markSeen(waiting.slice(0, 1)); setLeft(true) }}
      />
    </ProfileShell>
  )
}

const idOf = (subject: DetailSubject) => (subject.kind === 'concept' ? subject.concept.id : subject.awards[0].key)

/** The detail for an award: its achievement opened on that tier or year, or every edition of a secret. */
function subjectForAward(data: BadgesPayload, award: Award): DetailSubject | null {
  if (award.secret) return { kind: 'secret', awards: secretGroups(data.secrets.earned.filter((other) => other.key === award.key))[0], select: award.id }
  const concept = data.concepts.find((c) => c.id === award.concept)
  return concept ? { kind: 'concept', concept, select: award.id } : null
}

/** The detail for a stored key (a notification's View link). Unknown, retired and other members' keys open nothing. */
function subjectForKey(data: BadgesPayload, key: string): DetailSubject | null {
  if (key.startsWith('secret_')) {
    const awards = secretGroups(data.secrets.earned.filter((award) => award.key === key))[0]
    return awards ? { kind: 'secret', awards } : null
  }
  const concept = DEFINITIONS[key] && data.concepts.find((c) => c.id === DEFINITIONS[key].concept)
  return concept ? { kind: 'concept', concept, select: key } : null
}
