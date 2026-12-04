'use client'

import { useState, useEffect, useCallback, useId, useRef } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { ProfileShell } from '@/components/ProfileShell'
import { Lock, Sparkles, Ticket, Flame, MapPin, Mic, Users, Music, Building2, Handshake, ShoppingBag, ChevronDown, Check, HelpCircle } from 'lucide-react'
import type { BadgeCategory } from '@/lib/badges'
import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ProgressBar } from '@/components/ui/progress'
import { useIsClient } from '@/lib/hooks/browser-state'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import './badges.css'

interface Profile {
  display_name: string
  is_admin: boolean
}

// ---- Types matching the grouped API response ----

interface BadgeResponse {
  key: string
  name: string
  description: string
  category: BadgeCategory
  scope: 'lifetime' | 'year'
  criteria: string
  threshold?: number
  unlocked: boolean
  unlocked_at: string | null
  scope_year: number | null
  metadata: Record<string, unknown> | null
  image_url: string | null
}

interface SecretArtistBadge {
  key: string
  name: string
  description: string
  scope: 'lifetime' | 'year'
  scope_year: number | null
  unlocked: boolean
  unlocked_at: string | null
  image_url: string | null
  artist_name: string | null
}

interface YearGroup {
  year: number
  badges: BadgeResponse[]
}

interface BadgesPayload {
  lifetime: BadgeResponse[]
  years: YearGroup[]
  secretArtists: SecretArtistBadge[]
  attendedYears: number[]
  newlyUnlocked: string[]
  summary: {
    totalDefinitions: number
    totalSecretArtists: number
    lifetimeUnlocked: number
    lifetimeTotal: number
    unlockedByYear: Array<{ year: number; unlocked: number; total: number }>
  }
}

// ---- Category display helpers ----
// Icons share the theme accent (var(--primary)) rather than a hardcoded hue per
// category, so every theme and appearance stays coherent.

const CATEGORY_META: Record<BadgeCategory, { label: string; icon: ReactNode }> = {
  attendance: { label: 'Attendance', icon: <Ticket className="w-4 h-4" /> },
  streaks: { label: 'Streaks & Timing', icon: <Flame className="w-4 h-4" /> },
  venues: { label: 'Venues & Cities', icon: <MapPin className="w-4 h-4" /> },
  artists: { label: 'Artists', icon: <Mic className="w-4 h-4" /> },
  social: { label: 'Social', icon: <Users className="w-4 h-4" /> },
  merch: { label: 'Merch', icon: <ShoppingBag className="w-4 h-4" /> },
}

const CATEGORY_ORDER: BadgeCategory[] = [
  'attendance',
  'streaks',
  'venues',
  'artists',
  'social',
  'merch',
]

// ---- Placeholder badge icon by category ----

const PLACEHOLDER_ICONS: Record<BadgeCategory, ReactNode> = {
  attendance: <Ticket className="w-7 h-7" />,
  streaks: <Flame className="w-7 h-7" />,
  venues: <Building2 className="w-7 h-7" />,
  artists: <Music className="w-7 h-7" />,
  social: <Handshake className="w-7 h-7" />,
  merch: <ShoppingBag className="w-7 h-7" />,
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** Group badges by category, preserving category order */
function groupByCategory(
  badges: BadgeResponse[],
): Array<{ category: BadgeCategory; badges: BadgeResponse[] }> {
  const map = new Map<BadgeCategory, BadgeResponse[]>()
  for (const b of badges) {
    if (!map.has(b.category)) map.set(b.category, [])
    map.get(b.category)!.push(b)
  }
  return CATEGORY_ORDER.filter((c) => map.has(c)).map((c) => ({
    category: c,
    badges: map.get(c)!,
  }))
}

// ---- Tab definitions ----

type TabId = 'overview' | 'lifetime' | 'secret' | number

interface TabDef {
  id: TabId
  label: string
  icon?: ReactNode
  count?: string
}

// ---- Page component ----

export default function BadgesPage() {
  const mounted = useIsClient()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [data, setData] = useState<BadgesPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [activeTab, setActiveTab] = useState<TabId>('overview')
  const activeNavRef = useRef<HTMLButtonElement>(null)
  const focusScope = useRef(false)

  const router = useRouter()

  // Load the signed-in member's own profile (replaces the old localStorage
  // identity gate, P1-APP-10). is_admin comes from the verified app_admins
  // check in /api/profile, never a client-side name comparison.
  useEffect(() => {
    let cancelled = false
    fetch('/api/profile')
      .then((res) => {
        if (res.status === 401) {
          router.push('/auth/login')
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data) => {
        if (!cancelled && data) setProfile(data)
      })
      .catch((err) => console.error('Failed to load profile:', err))
    return () => {
      cancelled = true
    }
  }, [router])

  const fetchBadges = useCallback(async () => {
    if (!profile) return
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch('/api/badges')
      if (!res.ok) throw new Error('Could not load badges')
      const json: BadgesPayload = await res.json()
      setData(json)
    } catch (err) {
      console.error('Error fetching badges:', err)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [profile])

  useEffect(() => {
    if (profile) {
      queueMicrotask(() => fetchBadges())
    }
  }, [profile, fetchBadges])

  // Keep the selected section in view when the pill row scrolls (many years,
  // or a narrow screen).
  useEffect(() => {
    if (focusScope.current) {
      activeNavRef.current?.focus({ preventScroll: true })
      focusScope.current = false
    }
    activeNavRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [activeTab, data])

  function openScope(tab: TabId) {
    focusScope.current = true
    setActiveTab(tab)
  }

  // ---- Guards ----

  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Spinner size="lg" className="mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  // ---- Derived data ----
  const lifetimeSecrets = data
    ? data.secretArtists.filter((s) => s.scope === 'lifetime')
    : []
  const secretUnlocked = lifetimeSecrets.filter((s) => s.unlocked).length
  const yearlySecretUnlocked = data
    ? data.secretArtists.filter((s) => s.scope === 'year' && s.unlocked).length
    : 0
  const totalUnlocked = data
    ? data.summary.lifetimeUnlocked +
      data.summary.unlockedByYear.reduce((s, y) => s + y.unlocked, 0) +
      secretUnlocked +
      yearlySecretUnlocked
    : 0
  const totalBadges = data
    ? data.summary.lifetimeTotal +
      data.summary.unlockedByYear.reduce((s, y) => s + y.total, 0) +
      secretUnlocked +
      yearlySecretUnlocked
    : 0

  // Build tab list
  const tabs: TabDef[] = [
    { id: 'overview', label: 'Overview' },
    {
      id: 'lifetime',
      label: 'Lifetime',
      count: data ? `${data.summary.lifetimeUnlocked}/${data.summary.lifetimeTotal}` : undefined,
    },
    ...(data?.years.map((yg) => {
      const stat = data.summary.unlockedByYear.find((u) => u.year === yg.year)
      return {
        id: yg.year as TabId,
        label: String(yg.year),
        count: stat ? `${stat.unlocked}/${stat.total}` : undefined,
      }
    }) ?? []),
    ...(data && data.secretArtists.length > 0
      ? [{ id: 'secret' as TabId, label: 'Secret', icon: <Lock className="w-3.5 h-3.5" aria-hidden="true" /> }]
      : []),
  ]

  // Collect all badges + secrets for the overview
  const allBadges: BadgeResponse[] = data
    ? [...data.lifetime, ...data.years.flatMap((y) => y.badges)]
    : []

  // Recently unlocked: prioritize newly unlocked this session, then by date descending
  const newlySet = new Set(data?.newlyUnlocked ?? [])
  const recentlyUnlocked = allBadges
    .filter((b) => b.unlocked && b.unlocked_at)
    .sort((a, b) => {
      const aNew = newlySet.has(a.key) ? 1 : 0
      const bNew = newlySet.has(b.key) ? 1 : 0
      if (bNew !== aNew) return bNew - aNew
      return new Date(b.unlocked_at!).getTime() - new Date(a.unlocked_at!).getTime()
    })
    .slice(0, 5)

  // Also include recently unlocked secret badges
  const recentSecrets = (data?.secretArtists ?? [])
    .filter((s) => s.unlocked && s.unlocked_at)
    .map((s) => ({ ...s, _isSecret: true as const }))

  // Merge standard + secret recently unlocked, sort by session-new first then date desc
  const allRecentlyUnlocked = [
    ...recentlyUnlocked.map((b) => ({ ...b, _isSecret: false as const })),
    ...recentSecrets,
  ]
    .sort((a, b) => {
      const aNew = newlySet.has(a.key) ? 1 : 0
      const bNew = newlySet.has(b.key) ? 1 : 0
      if (bNew !== aNew) return bNew - aNew
      return new Date(b.unlocked_at!).getTime() - new Date(a.unlocked_at!).getTime()
    })
    .slice(0, 8)

  // Category progress across ALL scopes (lifetime + all years)
  const categoryProgress = CATEGORY_ORDER.map((cat) => {
    const catBadges = allBadges.filter((b) => b.category === cat)
    return {
      category: cat,
      unlocked: catBadges.filter((b) => b.unlocked).length,
      total: catBadges.length,
    }
  }).filter((c) => c.total > 0)

  const overallPct = totalBadges > 0 ? Math.round((totalUnlocked / totalBadges) * 100) : 0
  const secretTotalUnlocked = secretUnlocked + yearlySecretUnlocked

  return (
    <ProfileShell title="Badges">
      {/* ---- Loading skeleton ---- */}
      {loading && !data && (
        <div className="badges-layout" aria-hidden="true">
          <Skeleton className="h-36 rounded-card" />
          <Skeleton className="h-10" />
          <div className="badge-grid">
            {[...Array(6)].map((_, j) => (
              <Skeleton key={j} className="h-40 rounded-card" />
            ))}
          </div>
        </div>
      )}

      {loadError && !data && <ErrorState description="Your badges could not be loaded." onRetry={fetchBadges} />}

      {data && (
        <div className="badges-layout">
          {/* ---- Section navigation ---- */}
          <ChipGroup label="Badge sections" scroll className="badges-nav">
            {tabs.map((tab) => (
              <FilterChip
                key={String(tab.id)}
                ref={activeTab === tab.id ? activeNavRef : undefined}
                selected={activeTab === tab.id}
                icon={tab.icon}
                count={tab.count}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </FilterChip>
            ))}
          </ChipGroup>

          {/* ===== OVERVIEW ===== */}
          {activeTab === 'overview' && (
            <div className="badges-overview">
              <div className="badges-overview-main">
                {totalBadges > 0 && (
                  <section className="badges-hero" aria-label="Overall progress">
                    <ProgressRing percent={overallPct} />
                    <div className="badges-hero-summary">
                      <p className="badges-hero-count">
                        <strong>{totalUnlocked}</strong>
                        <span> / {totalBadges} unlocked</span>
                      </p>
                      <p className="badges-hero-note">
                        {totalUnlocked >= totalBadges
                          ? 'Every badge unlocked. Nicely done.'
                          : 'Keep going to shows to earn more badges!'}
                      </p>
                    </div>
                    <dl className="badges-hero-stats">
                        <div>
                          <dt>Lifetime</dt>
                          <dd>{data.summary.lifetimeUnlocked}/{data.summary.lifetimeTotal}</dd>
                        </div>
                        {data.secretArtists.length > 0 && (
                          <div>
                            <dt>Secret</dt>
                            <dd>{secretTotalUnlocked}</dd>
                          </div>
                        )}
                        <div>
                          <dt>Categories</dt>
                          <dd>{categoryProgress.length}</dd>
                        </div>
                    </dl>
                  </section>
                )}

                {allRecentlyUnlocked.length > 0 && (
                  <section aria-labelledby="badges-recent-heading" className="badges-recent">
                    <h2 id="badges-recent-heading" className="badges-heading">
                      <Sparkles aria-hidden="true" className="w-4 h-4" />
                      Recently unlocked
                    </h2>
                    <ul className="badges-showcase">
                      {allRecentlyUnlocked.map((badge) => {
                        const isNew = newlySet.has(badge.key)
                        const yearLabel =
                          'scope' in badge && badge.scope === 'year' && 'scope_year' in badge && badge.scope_year
                            ? ` [${badge.scope_year}]`
                            : ''
                        return (
                          <li
                            key={`${badge.key}-${('scope_year' in badge ? badge.scope_year : undefined) ?? 'secret'}`}
                            className="badges-showcase-item"
                          >
                            <Medal
                              state="unlocked"
                              secret={badge._isSecret}
                              compact
                              imageUrl={badge.image_url}
                              proxy={badge._isSecret}
                              fallback={
                                badge._isSecret ? (
                                  <Mic className="w-7 h-7" />
                                ) : (
                                  PLACEHOLDER_ICONS[('category' in badge ? badge.category : 'artists') as BadgeCategory]
                                )
                              }
                            />
                            <div className="badges-showcase-text">
                              <p className="badges-showcase-name">
                                {badge.name}
                                {yearLabel}
                              </p>
                              {badge.unlocked_at && (
                                <p className="badges-showcase-date">{formatDate(badge.unlocked_at)}</p>
                              )}
                              {isNew && <span className="badge-new">New</span>}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                )}
                {allRecentlyUnlocked.length === 0 && (
                  <EmptyState icon={Sparkles} title="No recent unlocks"
                    description="Badges you earn will appear here." />
                )}
              </div>

              <aside className="badges-overview-aside">
                {categoryProgress.length > 0 && (
                  <section aria-labelledby="badges-cat-heading">
                    <h2 id="badges-cat-heading" className="badges-heading">By category</h2>
                    <ul className="badge-cat-grid">
                      {categoryProgress.map(({ category, unlocked, total }) => {
                        const meta = CATEGORY_META[category]
                        const pct = total > 0 ? (unlocked / total) * 100 : 0
                        return (
                          <li key={category} className="badge-cat-tile">
                            <span className="badge-cat-icon" aria-hidden="true">{meta.icon}</span>
                            <span className="badge-cat-label">{meta.label}</span>
                            <span className="badge-cat-count">{unlocked}/{total}</span>
                            <ProgressBar decorative value={pct} size="sm" className="badge-cat-bar" />
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                )}

                <section aria-labelledby="badges-scope-heading">
                  <h2 id="badges-scope-heading" className="badges-heading">Lifetime and years</h2>
                  <div className="badge-scope-grid">
                    <ScopeTile
                      label="Lifetime"
                      unlocked={data.summary.lifetimeUnlocked}
                      total={data.summary.lifetimeTotal}
                      onClick={() => openScope('lifetime')}
                    />
                    {data.summary.unlockedByYear.map(({ year, unlocked, total }) => (
                      <ScopeTile
                        key={year}
                        label={String(year)}
                        unlocked={unlocked}
                        total={total}
                        onClick={() => openScope(year)}
                      />
                    ))}
                  </div>
                </section>
                {data.secretArtists.length > 0 && (
                  <section aria-labelledby="badges-secret-heading">
                    <h2 id="badges-secret-heading" className="badges-heading">
                      <Lock aria-hidden="true" className="size-4" /> Secret badges
                    </h2>
                    <ScopeTile label="Secret badges" unlocked={secretTotalUnlocked} total={null}
                      onClick={() => openScope('secret')} />
                  </section>
                )}
              </aside>
            </div>
          )}

          {/* ===== LIFETIME TAB ===== */}
          {activeTab === 'lifetime' && (
            <BadgeGrid
              key="lifetime"
              badges={data.lifetime}
              sectionLabel="Lifetime"
              unlocked={data.summary.lifetimeUnlocked}
              total={data.summary.lifetimeTotal}
              secretBadges={lifetimeSecrets}
            />
          )}

          {/* ===== YEAR TABS ===== */}
          {typeof activeTab === 'number' && (() => {
            const yg = data.years.find((y) => y.year === activeTab)
            if (!yg) return null
            const yearStats = data.summary.unlockedByYear.find(
              (u) => u.year === activeTab,
            )
            const yearSecrets = data.secretArtists.filter(
              (s) => s.scope === 'year' && s.scope_year === activeTab,
            )
            return (
              <BadgeGrid
                key={activeTab}
                badges={yg.badges}
                sectionLabel={String(activeTab)}
                unlocked={yearStats?.unlocked ?? 0}
                total={yearStats?.total ?? yg.badges.length}
                secretBadges={yearSecrets}
              />
            )
          })()}

          {/* ===== SECRET TAB ===== */}
          {activeTab === 'secret' && (
            <SecretBadgesTab badges={data.secretArtists} />
          )}
        </div>
      )}
    </ProfileShell>
  )
}

// ---- Shared presentational pieces ----

function ProgressRing({ percent }: { percent: number }) {
  const r = 42
  const c = 2 * Math.PI * r
  return (
    <div className="badges-ring" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <circle className="badges-ring-track" cx="50" cy="50" r={r} />
        <circle
          className="badges-ring-value"
          cx="50"
          cy="50"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - percent / 100)}
        />
      </svg>
      <span>{percent}%</span>
    </div>
  )
}

/** Round badge artwork (or a category placeholder) in unlocked / locked / secret states. */
function Medal({
  state,
  secret = false,
  compact = false,
  imageUrl,
  proxy = false,
  fallback,
}: {
  state: 'unlocked' | 'locked'
  secret?: boolean
  compact?: boolean
  imageUrl?: string | null
  proxy?: boolean
  fallback: ReactNode
}) {
  const src = imageUrl ? (proxy ? `/api/image-proxy?url=${encodeURIComponent(imageUrl)}` : imageUrl) : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const size = compact ? 48 : 64
  return (
    <span aria-hidden="true"
      className={`badge-medal badge-medal-${state}${secret ? ' badge-medal-secret' : ''}${compact ? ' badge-medal-compact' : ''}`}>
      <span className="badge-medal-face">
        {state === 'unlocked' && src && failedSrc !== src
          ? <Image unoptimized src={src} width={size} height={size} alt="" onError={() => setFailedSrc(src)} />
          : fallback}
      </span>
    </span>
  )
}

function ScopeTile({
  label,
  unlocked,
  total,
  onClick,
}: {
  label: string
  unlocked: number
  total: number | null
  onClick: () => void
}) {
  const pct = total && total > 0 ? (unlocked / total) * 100 : 0
  return (
    <Button type="button" variant="outline" onClick={onClick} className="badge-scope-tile">
      <span className="badge-scope-label">{total === null ? 'View secret badges' : label}</span>
      <span className="badge-scope-value">
        {unlocked}
        <span>/{total ?? '?'}</span>
      </span>
      {total !== null && (
        <ProgressBar decorative value={pct} size="sm" />
      )}
    </Button>
  )
}

// ---- Badge grid (used for Lifetime and Year tabs) ----

function BadgeGrid({
  badges,
  sectionLabel,
  unlocked,
  total,
  secretBadges,
}: {
  badges: BadgeResponse[]
  sectionLabel: string
  unlocked: number
  total: number
  secretBadges?: SecretArtistBadge[]
}) {
  const grouped = groupByCategory(badges)
  const pct = total > 0 ? (unlocked / total) * 100 : 0
  const hasSecrets = !!secretBadges && secretBadges.length > 0
  const [filter, setFilter] = useState<BadgeCategory | 'secret' | 'all'>('all')
  const showGroup = (c: BadgeCategory | 'secret') => filter === 'all' || filter === c
  const chipCount = grouped.length + (hasSecrets ? 1 : 0)

  return (
    <div className="badges-section">
      {/* Section header with progress */}
      <header className="badges-section-head">
        <div className="badges-section-title">
          <h2>{sectionLabel}</h2>
          <span>{unlocked}/{total} unlocked</span>
        </div>
        <ProgressBar decorative value={pct} size="lg" />
      </header>

      {/* Category navigation */}
      {chipCount > 1 && (
        <ChipGroup label="Filter by category" scroll className="badges-filter">
          <FilterChip selected={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </FilterChip>
          {grouped.map(({ category }) => (
            <FilterChip key={category} selected={filter === category} onClick={() => setFilter(category)}>
              {CATEGORY_META[category].label}
            </FilterChip>
          ))}
          {hasSecrets && (
            <FilterChip selected={filter === 'secret'} icon={<Lock aria-hidden="true" />} onClick={() => setFilter('secret')}>
              Secret
            </FilterChip>
          )}
        </ChipGroup>
      )}

      {/* Category groups */}
      {chipCount === 0 && <EmptyState icon={Ticket} title="No badges in this collection" />}
      {grouped.filter(({ category }) => showGroup(category)).map(({ category, badges: catBadges }) => {
        const meta = CATEGORY_META[category]
        const unlockedInCat = catBadges.filter((b) => b.unlocked).length

        return (
          <CollapsibleSection
            key={category}
            icon={meta.icon}
            label={meta.label}
            count={`${unlockedInCat}/${catBadges.length}`}
            pct={(unlockedInCat / catBadges.length) * 100}
          >
            <div className="badge-grid">
              {catBadges.map((badge) => (
                <BadgeCard
                  key={`${badge.key}-${badge.scope_year ?? 'lt'}`}
                  badge={badge}
                />
              ))}
            </div>
          </CollapsibleSection>
        )
      })}

      {/* Year-scoped secret badges inside year tab */}
      {hasSecrets && showGroup('secret') && (
        <CollapsibleSection
          icon={<Lock className="w-4 h-4" />}
          label="Secret"
          count={`${secretBadges.filter((s) => s.unlocked).length}/?`}
        >
          <div className="badge-grid">
            {secretBadges
              .filter((s) => s.unlocked)
              .map((badge) => (
                <SecretArtistCard
                  key={`${badge.key}-${badge.scope_year}`}
                  badge={badge}
                />
              ))}
            {secretBadges.some((s) => !s.unlocked) && <LockedPlaceholderCard />}
          </div>
        </CollapsibleSection>
      )}
    </div>
  )
}

// ---- Collapsible section ----

function CollapsibleSection({
  icon,
  label,
  count,
  pct,
  children,
  defaultOpen = true,
}: {
  icon: ReactNode
  label: string
  count: string
  pct?: number
  children: ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const contentId = useId()

  return (
    <section className="badges-group">
      <h3>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={contentId}
          className="badges-group-head"
        >
          <span className="badge-cat-icon" aria-hidden="true">{icon}</span>
          <span className="badges-group-label">{label}</span>
          <span className="badges-group-count">{count}</span>
          {pct !== undefined && (
            <ProgressBar decorative value={pct} size="sm" className="badges-group-bar" />
          )}
          <ChevronDown
            aria-hidden="true"
            className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          />
        </Button>
      </h3>
      <div id={contentId} hidden={!open}>{open && children}</div>
    </section>
  )
}

// ---- Badge card ----

function BadgeCard({ badge }: { badge: BadgeResponse }) {
  const placeholder = PLACEHOLDER_ICONS[badge.category]
  const state = badge.unlocked ? 'unlocked' : 'locked'

  return (
    <article className={`badge-card badge-card-${state}`}>
      <Medal
        state={state}
        imageUrl={badge.image_url}
        fallback={badge.unlocked ? placeholder : <Lock className="w-6 h-6" />}
      />
      <h4 className="badge-card-name">{badge.name}</h4>
      <p className="badge-card-desc">{badge.description}</p>
      <p className="badge-card-status">
        {badge.unlocked && badge.unlocked_at ? (
          <>
            <Check aria-hidden="true" className="w-3 h-3" />
            Unlocked {formatDate(badge.unlocked_at)}
          </>
        ) : badge.unlocked ? (
          <>
            <Check aria-hidden="true" className="w-3 h-3" />
            Unlocked
          </>
        ) : (
          <>
            <Lock aria-hidden="true" className="w-3 h-3" />
            Locked
          </>
        )}
      </p>
    </article>
  )
}

// ---- Secret badges tab ----

function SecretBadgesTab({ badges }: { badges: SecretArtistBadge[] }) {
  const lifetimeSecrets = badges.filter((s) => s.scope === 'lifetime')
  const yearlySecrets = badges.filter((s) => s.scope === 'year')

  // Group yearly by year
  const yearGroups = new Map<number, SecretArtistBadge[]>()
  for (const s of yearlySecrets) {
    if (s.scope_year) {
      if (!yearGroups.has(s.scope_year)) yearGroups.set(s.scope_year, [])
      yearGroups.get(s.scope_year)!.push(s)
    }
  }
  const sortedYears = [...yearGroups.keys()].sort((a, b) => b - a)

  const allUnlocked = badges.filter((b) => b.unlocked).length
  const hasLocked = badges.some((b) => !b.unlocked)

  return (
    <div className="badges-section">
      <header className="badges-section-head">
        <div className="badges-section-title">
          <h2>Secret badges</h2>
          <span>{allUnlocked} unlocked — see the right artists to discover more</span>
        </div>
      </header>

      {/* Lifetime secrets */}
      {lifetimeSecrets.length > 0 && (
        <CollapsibleSection
          icon={<Lock className="w-4 h-4" />}
          label="Lifetime"
          count={`${lifetimeSecrets.filter((s) => s.unlocked).length}/?`}
        >
          <div className="badge-grid">
            {lifetimeSecrets
              .filter((s) => s.unlocked)
              .map((badge) => (
                <SecretArtistCard key={badge.key} badge={badge} />
              ))}
            {lifetimeSecrets.some((s) => !s.unlocked) && (
              <LockedPlaceholderCard />
            )}
          </div>
        </CollapsibleSection>
      )}

      {/* Year-scoped secrets */}
      {sortedYears.map((year) => {
        const yearBadges = yearGroups.get(year)!
        return (
          <CollapsibleSection
            key={year}
            icon={<Lock className="w-4 h-4" />}
            label={String(year)}
            count={`${yearBadges.filter((s) => s.unlocked).length}/?`}
          >
            <div className="badge-grid">
              {yearBadges
                .filter((s) => s.unlocked)
                .map((badge) => (
                  <SecretArtistCard
                    key={`${badge.key}-${badge.scope_year}`}
                    badge={badge}
                  />
                ))}
              {yearBadges.some((s) => !s.unlocked) && (
                <LockedPlaceholderCard />
              )}
            </div>
          </CollapsibleSection>
        )
      })}

      {/* If no secrets at all yet but there are locked ones */}
      {allUnlocked === 0 && hasLocked && (
        <div className="badges-empty">
          <Lock aria-hidden="true" className="w-8 h-8" />
          <p>No secret badges unlocked yet. Keep exploring!</p>
        </div>
      )}
    </div>
  )
}

// ---- Locked placeholder card ----

function LockedPlaceholderCard() {
  return (
    <article className="badge-card badge-card-locked badge-card-secret-locked">
      <span aria-hidden="true" className="badge-medal badge-medal-locked badge-medal-hidden">
        <span className="badge-medal-face"><HelpCircle className="w-6 h-6" /></span>
      </span>
      <h4 className="badge-card-name">???</h4>
      <p className="badge-card-desc">See the right artist to unlock</p>
      <p className="badge-card-status">
        <Lock aria-hidden="true" className="w-3 h-3" />
        Secret
      </p>
    </article>
  )
}

// ---- Secret artist card ----

function SecretArtistCard({ badge }: { badge: SecretArtistBadge }) {
  return (
    <article className="badge-card badge-card-unlocked badge-card-secret">
      <Medal
        state="unlocked"
        secret
        imageUrl={badge.image_url}
        proxy
        fallback={<Mic className="w-6 h-6" />}
      />
      <h4 className="badge-card-name">{badge.name}</h4>
      <p className="badge-card-desc">{badge.description}</p>
      <p className="badge-card-status">
        <Check aria-hidden="true" className="w-3 h-3" />
        {badge.unlocked_at ? `Unlocked ${formatDate(badge.unlocked_at)}` : 'Unlocked'}
      </p>
    </article>
  )
}
