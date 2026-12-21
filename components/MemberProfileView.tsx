'use client'

// The community member profile (Phase 6A, DEC-137; refreshed in MAINT-13B): who the member is,
// attended counts, badge shelf (right column on desktop, first section on mobile), upcoming Going/Maybe
// plans, and year-filtered history. Separate from the private My Profile dashboard.

import { useCallback, useEffect, useId, useState, useRef } from 'react'
import Link from 'next/link'
import { Pencil } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { EntityHeader } from '@/components/detail/EntityHeader'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { ActionButton, Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { FigureGroup } from '@/components/ui/figure-group'
import { IdentityThumb } from '@/components/ui/identity-row'
import { venuePath } from '@/lib/entities'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { cameBackHere, listState, restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import type { MemberProfileBadge, MemberProfileData, MemberProfileShow } from '@/lib/member-profile-read'
import { settingsHref } from '@/lib/settings-sections'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'

const BADGE_PREVIEW_WIDE = 8
const BADGE_PREVIEW_NARROW = 4
const HISTORY_PREVIEW = 12

function ShowRows({ shows, inYear }: { shows: readonly MemberProfileShow[]; inYear?: boolean }) {
  return (
    <ul className="detail-rows detail-rows-thumbs">
      {shows.map((show) => {
        const status = 'status' in show ? (show as MemberProfileShow & { status?: 'going' | 'maybe' }).status : undefined
        const dateLabel = inYear
          ? formatUserTime(show.date_time, '').replace(/, \d{4}$/, '')
          : formatUserTime(show.date_time, '')
        return (
          <li key={show.id}>
            <IdentityThumb src={show.poster_url} kind="show" size={32} className="detail-row-thumb" generated={{ id: show.id, title: show.title, venue: show.venue, city: show.city }} />
            <time dateTime={show.date_time}>{dateLabel}</time>
            <div className="min-w-0">
              <Link href={showPath(show)} className="member-show-title" prefetch={false}>{show.title}</Link>
              <p className="member-show-place">
                {show.venue_id ? <Link href={venuePath(show.venue_id)} className="member-inline-link" prefetch={false}>{show.venue}</Link> : show.venue}
                {' · '}{show.city}
              </p>
            </div>
            {status && <Badge variant={status === 'going' ? 'success' : 'warning'}>{status === 'going' ? 'Going' : 'Maybe'}</Badge>}
          </li>
        )
      })}
    </ul>
  )
}

function MemberBadgeShelf({ badges }: { badges: readonly MemberProfileBadge[] }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const wide = useMediaQuery('(min-width: 760px)')
  const previewCount = wide ? BADGE_PREVIEW_WIDE : BADGE_PREVIEW_NARROW
  const visible = open ? badges : badges.slice(0, previewCount)

  if (badges.length === 0) {
    return <p className="detail-quiet">No badges earned yet.</p>
  }

  return (
    <>
      <ul id={listId} className={open ? 'detail-badge-list' : 'detail-shelf'}>
        {visible.map((badge) => (
          <li key={badge.id}>
            {badge.secret
              ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={open ? 48 : 56} />
              : <AchievementMedal artKey={badge.artworkKey} size={open ? 48 : 56} />}
            <div className="min-w-0">
              <p className="detail-badge-name">{badge.name}</p>
              {open && <p className="detail-badge-desc">{badge.description}</p>}
              {open && badge.years.length > 0 && (
                <p className="detail-badge-desc tabular-nums">{badge.years.join(' · ')}</p>
              )}
            </div>
          </li>
        ))}
      </ul>
      <ActionButton
        type="button"
        className="detail-more"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? 'Show fewer badges' : badges.length === 1 ? 'View badge details' : `View all badges (${badges.length})`}
      </ActionButton>
    </>
  )
}

export function MemberProfileView({ data, isOwner }: { data: MemberProfileData; isOwner: boolean }) {
  const { profile, stats, upcoming, history, badges, together, unavailable } = data
  const [period, setPeriod] = useState<'all' | number>('all')
  const [showAllHistory, setShowAllHistory] = useState(false)
  const historyListId = useId()

  // Return navigation (FC-048, QA-011): the period, the expanded history and the scroll position come back with Back.
  // Read after hydration (the page is rendered on the server), and only for this member's own profile page.
  const stateKey = `member:${profile.id}`
  const [cameBack] = useState(cameBackHere)
  // Taken once: the development double mount saves the untouched page in between, which must not replace what was read.
  const taken = useRef(false)
  useEffect(() => {
    if (taken.current) return
    taken.current = true
    const saved = listState.take<{ period: 'all' | number; all: boolean; scrollY: number }>(stateKey, cameBack)
    if (!saved) return
    queueMicrotask(() => {
      setPeriod(saved.period)
      setShowAllHistory(saved.all)
      restoreScroll(saved.scrollY)
    })
  }, [stateKey, cameBack])
  const snapshot = useCallback((scrollY: number) => ({ period, all: showAllHistory, scrollY }), [period, showAllHistory])
  useSaveOnLeave(stateKey, snapshot)

  const showsUnavailable = unavailable.includes('shows')
  const badgesUnavailable = unavailable.includes('badges')
  const selected = period === 'all' ? stats.allTime : stats.byYear[period] ?? stats.allTime
  const shownHistory = period === 'all' ? history : history.filter((show) => show.year === period)
  const visibleHistory = showAllHistory ? shownHistory : shownHistory.slice(0, HISTORY_PREVIEW)
  const historyYears = [...new Set(visibleHistory.map((show) => show.year))]

  return (
    <main id="main-content" tabIndex={-1} className="show-page member-page">
      <DetailBackLink />
      <div className="show-detail detail-flow">
        <EntityHeader
          variant="member"
          art={<Avatar name={profile.displayName} url={profile.avatarUrl} size={128} />}
          title={profile.displayName}
          accentSrc={profile.avatarUrl}
          accentSeed={profile.id}
          meta={(
            <>
              <span>
                {profile.username ? `Member · @${profile.username}` : 'Member'}
                {/* Plain text in the member's own words (V2.1 Task 8); bdi keeps right-to-left or mixed text from reordering what is around it. */}
                {profile.pronouns && <>{' · '}<bdi className="member-pronouns">{profile.pronouns}</bdi></>}
              </span>
            </>
          )}
          description={profile.bio}
          actions={isOwner ? (
            <div className="detail-action-row">
              <Button asChild variant="outline" size="icon-sm">
                <Link href={settingsHref('account')} title="Edit profile in Settings">
                  <Pencil aria-hidden="true" /><span className="sr-only">Edit profile in Settings</span>
                </Link>
              </Button>
            </div>
          ) : null}
          figures={showsUnavailable ? (
            <p className="detail-quiet">Attendance could not be loaded right now.</p>
          ) : (
            <>
              <FigureGroup
                title={period === 'all' ? 'Attended, all time' : `Attended in ${period}`}
                live="polite"
                figures={[
                  { label: 'Shows', value: selected.shows },
                  { label: 'Artists', value: selected.uniqueArtists },
                  { label: 'Venues', value: selected.uniqueVenues },
                  ...(selected.sets > 0 ? [{ label: 'Sets', value: selected.sets }] : []),
                ]}
              />
              {/* How many shows the viewer and this member have both been to: shown with the member's figures, not their name. */}
              {!isOwner && typeof together === 'number' && (
                <FigureGroup title="With you" figures={[{ label: together === 1 ? 'Show together' : 'Shows together', value: together }]} />
              )}
            </>
          )}
        />

        <div className="detail-split">
          <aside className="detail-rail">
            <section aria-labelledby="member-badges" className="detail-section">
              <div className="detail-section-head">
                <h2 id="member-badges">Badges</h2>
                {!badgesUnavailable && <span className="detail-count">{badges.length} earned</span>}
              </div>
              {badgesUnavailable
                ? <p className="detail-quiet">Badges could not be loaded right now.</p>
                : <MemberBadgeShelf badges={badges} />}
            </section>
          </aside>

          <div className="detail-stack">
            <section aria-labelledby="member-upcoming" className="detail-section">
              <div className="detail-section-head">
                <h2 id="member-upcoming">Upcoming plans</h2>
              </div>
              {showsUnavailable
                ? <p className="detail-quiet">Plans could not be loaded right now.</p>
                : upcoming.length === 0
                  ? <p className="detail-quiet">No upcoming Going or Maybe shows.</p>
                  : <ShowRows shows={upcoming} />}
            </section>

            <section aria-labelledby="member-history" className="detail-section">
              <div className="detail-section-head">
                <h2 id="member-history">{period === 'all' ? 'History' : `History · ${period}`}</h2>
              </div>
              {showsUnavailable ? (
                <p className="detail-quiet">History could not be loaded right now.</p>
              ) : (
                <>
                  {stats.years.length > 0 && (
                    <ChipGroup label="Period for figures and history" scroll>
                      <FilterChip
                        selected={period === 'all'}
                        onClick={() => { setPeriod('all'); setShowAllHistory(false) }}
                      >
                        All time
                      </FilterChip>
                      {stats.years.map((year) => (
                        <FilterChip
                          key={year}
                          selected={period === year}
                          onClick={() => { setPeriod(year); setShowAllHistory(false) }}
                          className="tabular-nums"
                        >
                          {year}
                        </FilterChip>
                      ))}
                    </ChipGroup>
                  )}
                  {shownHistory.length === 0 ? (
                    <p className="detail-quiet">
                      No attended shows {period === 'all' ? 'yet' : `in ${period}`}.
                    </p>
                  ) : (
                    <>
                      <div id={historyListId} className="detail-history-years">
                        {historyYears.map((year) => {
                          const yearCount = stats.byYear[year]?.shows ?? shownHistory.filter((show) => show.year === year).length
                          return (
                            <div key={year} className="detail-year">
                              <h3>
                                {year} <span>{yearCount} show{yearCount === 1 ? '' : 's'}</span>
                              </h3>
                              <ShowRows inYear shows={visibleHistory.filter((show) => show.year === year)} />
                            </div>
                          )
                        })}
                      </div>
                      {shownHistory.length > HISTORY_PREVIEW && (
                        <ActionButton
                          type="button"
                          className="detail-more"
                          aria-expanded={showAllHistory}
                          aria-controls={historyListId}
                          onClick={() => setShowAllHistory((current) => !current)}
                        >
                          {showAllHistory ? 'Show fewer' : `Show all ${shownHistory.length}`}
                        </ActionButton>
                      )}
                    </>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </div>
    </main>
  )
}
