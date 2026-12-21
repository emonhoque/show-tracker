'use client'

import { BadgesLoading } from '@/components/PageLoading'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useIsClient } from '@/lib/hooks/browser-state'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AchievementCard } from '@/components/achievements/AchievementCard'
import { TrackCard } from '@/components/achievements/TrackCard'
import { EditionChips } from '@/components/achievements/EditionChips'
import { CollectionMasthead } from '@/components/achievements/CollectionMasthead'
import { NextUp } from '@/components/achievements/NextUp'
import { AchievementDetail, type DetailSubject } from '@/components/achievements/AchievementDetail'
import { awardDateLine } from '@/components/achievements/format'
import { Skeleton } from '@/components/ui/skeleton'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ErrorState } from '@/components/ui/state-panel'
import { CATEGORY_LABELS, CATEGORY_ORDER, DEFINITIONS, type AchievementCategory } from '@/lib/achievements/catalogue'
import { artworkKeyOf, accomplishment, awardsByYear, closestToEarning, type Award, type CollectionTotals, type ConceptView } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'
import type { QualifyingRecords } from '@/lib/achievements/qualifying'
import '@/components/achievements/achievements.css'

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
  currentYear: number
}

type StatusFilter = 'all' | 'earned' | 'locked'

const NEXT_UP_LIMIT = 3

const normalize = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')

/**
 * Badges (MAINT-12 §8): the member's achievement collection. Overview measures, recently earned, the milestone tracks,
 * every achievement by category with search and an Earned / Locked filter, and the secret achievements they have
 * discovered beside one anonymous count of those still hidden. Retired achievements never appear; nothing is a
 * percentage of the catalogue. Opening the page acknowledges unseen awards (they are marked New here).
 */
export default function BadgesPage() {
  const mounted = useIsClient()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [data, setData] = useState<BadgesPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<AchievementCategory | 'all' | 'year'>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [subject, setSubject] = useState<DetailSubject | null>(null)

  const fetchBadges = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch('/api/badges', { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load achievements')
      setData(await res.json())
    } catch (err) {
      console.error('Error fetching achievements:', err)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  // Loaded alongside the profile, not after it: the route verifies the session itself (P9-27).
  useEffect(() => {
    queueMicrotask(() => fetchBadges())
  }, [fetchBadges])

  // A notification's "View" links here with ?achievement=<key>: open that achievement once the collection is loaded.
  useEffect(() => {
    if (!data) return
    const params = new URLSearchParams(window.location.search)
    const key = params.get('achievement')
    if (!key) return
    params.delete('achievement')
    window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`)
    queueMicrotask(() => setSubject(subjectForKey(data, key)))
  }, [data])

  const newIds = useMemo(() => new Set(data?.newIds ?? []), [data])

  // FT-0199: the "Year earned" view lists every earned award under the year it was achieved, by name search only (a locked
  // achievement has no year, so the Locked filter leaves it empty).
  const yearGroups = useMemo(() => {
    if (!data || category !== 'year' || status === 'locked') return []
    const needle = normalize(query.trim())
    return awardsByYear(data.awards.filter((award) => !needle || normalize(award.name).includes(needle)))
      .filter((group) => group.awards.length)
  }, [data, query, category, status])

  const { tracks, groups } = useMemo(() => {
    if (!data || category === 'year') return { tracks: [], groups: [] }
    const needle = normalize(query.trim())
    const matches = (concept: ConceptView) =>
      (category === 'all' || concept.category === category) &&
      (status === 'all' || (status === 'earned') === concept.earned) &&
      (!needle || normalize(concept.name).includes(needle) ||
        (concept.tiers ?? []).some((tier) => normalize(tier.name).includes(needle)))
    const visible = data.concepts.filter(matches)
    return {
      tracks: visible.filter((concept) => concept.kind === 'track'),
      groups: CATEGORY_ORDER
        .map((id) => ({ id, concepts: visible.filter((concept) => concept.kind === 'standalone' && concept.category === id) }))
        .filter((group) => group.concepts.length),
    }
  }, [data, query, category, status])

  const nextUp = useMemo(() => closestToEarning(data?.concepts ?? [], NEXT_UP_LIMIT), [data])

  // The tally beside each filter and each category: of everything, never of the current search.
  const { statusOptions, categoryTotals } = useMemo(() => {
    const concepts = data?.concepts ?? []
    const earned = concepts.filter((concept) => concept.earned).length
    const byCategory = new Map<AchievementCategory, { earned: number; total: number }>()
    for (const concept of concepts) {
      if (concept.kind !== 'standalone') continue
      const tally = byCategory.get(concept.category) ?? { earned: 0, total: 0 }
      byCategory.set(concept.category, { earned: tally.earned + (concept.earned ? 1 : 0), total: tally.total + 1 })
    }
    const count = (label: string, n: number) => <>{label} <span className="ach-count">{n}</span></>
    return {
      statusOptions: [
        { value: 'all', label: count('All', concepts.length) },
        { value: 'earned', label: count('Earned', earned) },
        { value: 'locked', label: count('Locked', concepts.length - earned) },
      ] as const,
      categoryTotals: byCategory,
    }
  }, [data])

  const secretGroups = useMemo(() => {
    const byKey = new Map<string, Award[]>()
    for (const award of data?.secrets.earned ?? []) byKey.set(award.key, [...(byKey.get(award.key) ?? []), award])
    return [...byKey.values()].sort((a, b) => a[0].name.localeCompare(b[0].name))
  }, [data])

  if (profileFailed) return <ProfileLoadError page="Badges" onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <ProfileShell title="Badges">
        <BadgesLoading />
      </ProfileShell>
    )
  }

  const isNew = (concept: ConceptView) =>
    concept.editions.some((award) => newIds.has(award.id)) || (concept.tiers ?? []).some((tier) => tier.award && newIds.has(tier.award.id))
  const filtering = query.trim() !== '' || category !== 'all' || status !== 'all'
  const showSecrets = !!data && (secretGroups.length > 0 || data.secrets.hidden > 0) && !filtering

  return (
    <ProfileShell title="Badges">
      {loading && !data && (
        <div className="ach-layout" aria-hidden="true">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-10" />
          <div className="ach-grid">
            {[...Array(8)].map((_, j) => <Skeleton key={j} className="h-44 rounded-card" />)}
          </div>
        </div>
      )}

      {loadError && !data && <ErrorState description="Your achievements could not be loaded." onRetry={fetchBadges} />}

      {data && (
        <div className="ach-layout">
          <CollectionMasthead
            totals={data.totals}
            latest={data.recent[0] ?? null}
            newCount={newIds.size}
            fallbackArtKey={data.concepts.find((concept) => concept.kind === 'track')?.artworkKey ?? null}
          />

          <NextUp items={nextUp} onOpen={(item) => setSubject({ kind: 'concept', concept: item.concept })} />

          {data.recent.length > 0 && (
            <section className="ach-section" aria-labelledby="ach-recent-heading">
              <div className="ach-section-head">
                <h2 id="ach-recent-heading">Recently earned</h2>
              </div>
              <ul className="ach-recent">
                {data.recent.map((award) => (
                  <li key={award.id}>
                    <AwardItem award={award} isNew={newIds.has(award.id)} onOpen={() => setSubject(subjectForAward(data, award))} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="ach-section" aria-labelledby="ach-browse-heading">
            <div className="ach-section-head">
              <h2 id="ach-browse-heading">All achievements</h2>
            </div>
            <div className="ach-filters">
              <div className="ach-filters-row">
                <SearchField value={query} onValueChange={setQuery} label="Search achievements" placeholder="Search by achievement or tier" />
                <SegmentedControl options={statusOptions} value={status} onValueChange={setStatus} label="Show" />
              </div>
              <ChipGroup label="Category" scroll>
                <FilterChip selected={category === 'all'} onClick={() => setCategory('all')}>All</FilterChip>
                {CATEGORY_ORDER.map((id) => (
                  <FilterChip key={id} selected={category === id} onClick={() => setCategory(id)}>{CATEGORY_LABELS[id]}</FilterChip>
                ))}
                <FilterChip selected={category === 'year'} onClick={() => setCategory('year')}>Year earned</FilterChip>
              </ChipGroup>
            </div>

            {yearGroups.map((group) => (
              <div key={group.year ?? 'unknown'} className="ach-group">
                <h3>{group.year ?? 'Date not known'}</h3>
                <ul className="ach-recent">
                  {group.awards.map((award) => (
                    <li key={award.id}>
                      <AwardItem award={award} isNew={newIds.has(award.id)} onOpen={() => setSubject(subjectForAward(data, award))} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {tracks.length > 0 && (
              <div className="ach-group">
                <h3>Milestone tracks</h3>
                <div className="ach-tracks">
                  {tracks.map((concept) => (
                    <TrackCard key={concept.id} concept={concept} isNew={isNew(concept)}
                      onOpen={() => setSubject({ kind: 'concept', concept })} />
                  ))}
                </div>
              </div>
            )}

            {groups.map((group) => (
              <div key={group.id} className="ach-group">
                <h3>
                  {CATEGORY_LABELS[group.id]}
                  {categoryTotals.get(group.id) && (
                    <span>{categoryTotals.get(group.id)!.earned} of {categoryTotals.get(group.id)!.total} earned</span>
                  )}
                </h3>
                <ul className="ach-grid">
                  {group.concepts.map((concept) => (
                    <li key={concept.id}>
                      <AchievementCard concept={concept} isNew={isNew(concept)} onOpen={() => setSubject({ kind: 'concept', concept })} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {!tracks.length && !groups.length && !yearGroups.length && (
              <p className="ach-empty" role="status">No achievements match. Clear the search or choose another filter.</p>
            )}
          </section>

          {showSecrets && (
            <section className="ach-section" aria-labelledby="ach-secret-heading">
              <div className="ach-section-head">
                <h2 id="ach-secret-heading">Secret achievements</h2>
                <p>Hidden until you earn them.</p>
              </div>
              <ul className="ach-grid">
                {secretGroups.map((awards) => (
                  <li key={awards[0].key}>
                    <button type="button" className="ach-card ach-tile" aria-haspopup="dialog"
                      onClick={() => setSubject({ kind: 'secret', awards })}>
                      <AchievementMedal secret="earned" secretArtwork={awards[0].secret ?? undefined} size={96} />
                      <span className="ach-text">
                        <span className="ach-name">{awards[0].name}</span>
                        {awards.some((award) => newIds.has(award.id)) && <span className="ach-new">New</span>}
                        <span className="ach-state" data-earned="">Earned</span>
                      </span>
                      {awards[0].scope === 'year' && <EditionChips editions={awards} label={`${awards[0].name}: earned years`} />}
                    </button>
                  </li>
                ))}
                {data.secrets.hidden > 0 && (
                  <li>
                    <div className="ach-card ach-tile ach-static" data-state="locked">
                      <AchievementMedal secret="locked" size={96} />
                      <span className="ach-text">
                        <span className="ach-name">{data.secrets.hidden} still hidden</span>
                        <span className="ach-meta">Keep going to shows and collecting to find them.</span>
                      </span>
                    </div>
                  </li>
                )}
              </ul>
            </section>
          )}
        </div>
      )}

      <AchievementDetail subject={subject} evidence={data?.evidence ?? {}} qualifying={data?.qualifying ?? {}} onClose={() => setSubject(null)} />
    </ProfileShell>
  )
}

/** One earned award as a row: the medal, its name, what it was for and when (Recently earned and the Year earned view). */
function AwardItem({ award, isNew, onOpen }: { award: Award; isNew: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="ach-recent-item" aria-haspopup="dialog" data-new={isNew ? '' : undefined} onClick={onOpen}>
      {award.secret
        ? <AchievementMedal secret="earned" secretArtwork={award.secret} size={48} loading="eager" />
        : <AchievementMedal artKey={artworkKeyOf(award)} size={48} loading="eager" />}
      <span className="ach-text">
        <span className="ach-name">{award.name}</span>
        <span className="ach-meta">{accomplishment(award)}</span>
        <span className="ach-meta">{awardDateLine(award)}</span>
        {isNew && <span className="ach-new">New</span>}
      </span>
    </button>
  )
}

/** The detail for an award: its concept card, or every edition of a secret. */
function subjectForAward(data: BadgesPayload, award: Award): DetailSubject | null {
  if (award.secret) return { kind: 'secret', awards: data.secrets.earned.filter((other) => other.key === award.key) }
  const concept = data.concepts.find((c) => c.id === award.concept)
  return concept ? { kind: 'concept', concept } : null
}

/** The detail for a stored key (a notification's View link). Unknown, retired and other members' keys open nothing. */
function subjectForKey(data: BadgesPayload, key: string): DetailSubject | null {
  if (key.startsWith('secret_')) {
    const awards = data.secrets.earned.filter((award) => award.key === key)
    return awards.length ? { kind: 'secret', awards } : null
  }
  const concept = DEFINITIONS[key] && data.concepts.find((c) => c.id === DEFINITIONS[key].concept)
  return concept ? { kind: 'concept', concept } : null
}
