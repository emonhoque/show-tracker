'use client'

// The community member profile (Phase 6A, DEC-137): who the member is (name, photo, username, bio), what they have
// attended (all time or one Eastern-time year), their upcoming Going and Maybe plans, their history and their earned
// badges (unlocked secret badges included, financial badges never; MAINT-07.2). Separate from the private My Profile dashboard. Data arrives already projected by the server
// (lib/member-profile-read.ts); nothing private is passed in.

import { useState } from 'react'
import Link from 'next/link'
import { settingsHref } from '@/lib/settings-sections'
import { ArrowLeft, Building2, Flame, Handshake, Music, Pencil, ShoppingBag, Ticket } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { ActionButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { BadgeMedal } from '@/components/BadgeMedal'
import { venuePath } from '@/lib/entities'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'
import type { BadgeCategory } from '@/lib/badge-definitions'
import type { MemberProfileData, MemberProfileShow } from '@/lib/member-profile-read'

const BADGE_ICONS: Record<BadgeCategory, React.ReactNode> = {
  attendance: <Ticket className="w-6 h-6" />,
  streaks: <Flame className="w-6 h-6" />,
  venues: <Building2 className="w-6 h-6" />,
  artists: <Music className="w-6 h-6" />,
  social: <Handshake className="w-6 h-6" />,
  merch: <ShoppingBag className="w-6 h-6" />,
}

const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`

function ShowRow({ show, status }: { show: MemberProfileShow; status?: 'going' | 'maybe' }) {
  return (
    <li className="member-show">
      <time dateTime={show.date_time} className="member-show-date">{formatUserTime(show.date_time, '')}</time>
      <div className="min-w-0">
        <Link href={showPath(show.id)} className="member-show-title">{show.title}</Link>
        <p className="member-show-place">
          {show.venue_id ? <Link href={venuePath(show.venue_id)} className="member-inline-link">{show.venue}</Link> : show.venue}
          {' · '}{show.city}
        </p>
      </div>
      {status && <Badge variant={status === 'going' ? 'success' : 'warning'}>{status === 'going' ? 'Going' : 'Maybe'}</Badge>}
    </li>
  )
}

export function MemberProfileView({ data, isOwner }: { data: MemberProfileData; isOwner: boolean }) {
  const { profile, stats, upcoming, history, badges, unavailable } = data
  const [period, setPeriod] = useState<'all' | number>('all')
  const selected = period === 'all' ? stats.allTime : stats.byYear[period] ?? stats.allTime
  const shownHistory = period === 'all' ? history : history.filter((show) => show.year === period)
  const showsUnavailable = unavailable.includes('shows')
  const periodLabel = period === 'all' ? 'all time' : String(period)
  const notes = [
    selected.unlinkedArtistEntries > 0 && `${count(selected.unlinkedArtistEntries, 'billed artist')} not yet linked to an artist page ${selected.unlinkedArtistEntries === 1 ? 'is' : 'are'} not counted.`,
    selected.showsWithoutVenue > 0 && `${count(selected.showsWithoutVenue, 'show')} without a linked venue ${selected.showsWithoutVenue === 1 ? 'is' : 'are'} not counted as venues.`,
  ].filter(Boolean)

  return (
    <main id="main-content" tabIndex={-1} className="show-page member-page">
      <div className="show-detail-back">
        <ActionButton asChild><Link href="/shows"><ArrowLeft aria-hidden="true" />Shows</Link></ActionButton>
      </div>
      <div className="show-detail">
        <header className="member-header">
          <Avatar name={profile.displayName} url={profile.avatarUrl} size={88} className="text-2xl" />
          <div className="min-w-0">
            <p className="entity-kind">Member</p>
            <h1 className="series-title">{profile.displayName}</h1>
            {profile.username && <p className="member-username">@{profile.username}</p>}
            {profile.bio && <p className="member-bio">{profile.bio}</p>}
          </div>
        </header>
        {isOwner && (
          <div className="series-actions">
            <ActionButton asChild><Link href={settingsHref('account')}><Pencil aria-hidden="true" />Edit profile in Settings</Link></ActionButton>
          </div>
        )}

        <section aria-labelledby="member-stats" className="series-section">
          <h2 id="member-stats" className="series-section-title">Shows attended</h2>
          {showsUnavailable ? <p className="text-sm text-muted-foreground">Attendance could not be loaded right now.</p> : (
            <>
              {stats.years.length > 0 && (
                <ChipGroup label="Period" scroll>
                  <FilterChip selected={period === 'all'} onClick={() => setPeriod('all')}>All time</FilterChip>
                  {stats.years.map((year) => (
                    <FilterChip key={year} selected={period === year} onClick={() => setPeriod(year)} className="tabular-nums">{year}</FilterChip>
                  ))}
                </ChipGroup>
              )}
              <dl className="member-stats" aria-label={`Statistics for ${periodLabel}`}>
                <div><dt>Shows</dt><dd>{selected.shows}</dd></div>
                <div><dt>Artists</dt><dd>{selected.uniqueArtists}</dd></div>
                <div><dt>Venues</dt><dd>{selected.uniqueVenues}</dd></div>
              </dl>
              {notes.length > 0 && <p className="text-xs text-muted-foreground">{notes.join(' ')}</p>}
            </>
          )}
        </section>

        <section aria-labelledby="member-upcoming" className="series-section">
          <h2 id="member-upcoming" className="series-section-title">Upcoming plans</h2>
          {showsUnavailable ? <p className="text-sm text-muted-foreground">Plans could not be loaded right now.</p>
            : upcoming.length === 0 ? <p className="text-sm text-muted-foreground">No upcoming Going or Maybe shows.</p>
            : <ul className="member-shows">{upcoming.map((show) => <ShowRow key={show.id} show={show} status={show.status} />)}</ul>}
        </section>

        <section aria-labelledby="member-history" className="series-section">
          <h2 id="member-history" className="series-section-title">History{period === 'all' ? '' : ` · ${period}`}</h2>
          {showsUnavailable ? <p className="text-sm text-muted-foreground">History could not be loaded right now.</p>
            : shownHistory.length === 0 ? <p className="text-sm text-muted-foreground">No attended shows {period === 'all' ? 'yet' : `in ${period}`}.</p>
            : <ul className="member-shows">{shownHistory.map((show) => <ShowRow key={show.id} show={show} />)}</ul>}
        </section>

        <section aria-labelledby="member-badges" className="series-section">
          <h2 id="member-badges" className="series-section-title">Badges</h2>
          {unavailable.includes('badges') ? <p className="text-sm text-muted-foreground">Badges could not be loaded right now.</p>
            : badges.length === 0 ? <p className="text-sm text-muted-foreground">No badges unlocked yet.</p>
            : (
              <ul className="member-badges">
                {badges.map((badge) => (
                  <li key={`${badge.key}-${badge.scopeYear ?? 'lifetime'}`} className="member-badge">
                    <BadgeMedal state="unlocked" compact secret={badge.secret} proxy={badge.secret} imageUrl={badge.imageUrl}
                      fallback={BADGE_ICONS[badge.category]} />
                    <div className="min-w-0">
                      <p className="member-badge-name">{badge.name}{badge.scopeYear ? <span className="tabular-nums"> · {badge.scopeYear}</span> : null}</p>
                      <p className="member-badge-desc">{badge.description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>
    </main>
  )
}
