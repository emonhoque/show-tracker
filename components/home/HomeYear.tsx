'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { ArrowRight } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { ProgressBar } from '@/components/ui/progress'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { figureGoals, type FigureKey, type Period } from '@/lib/dashboard/figures'
import { formatBadgeMonth } from '@/lib/dashboard/format'
import type { DashboardBadge, ShowStats } from '@/lib/dashboard/types'
import { goalTitle, type GoalView } from '@/lib/goals'
import { InfoPopover } from './ActivityInfo'
import { SectionError } from './SectionError'
import { SectionHeader } from './SectionHeader'
import '@/components/goals/goals.css'

const FIGURES: ReadonlyArray<{ key: FigureKey; label: string }> = [
  { key: 'pastShows', label: 'Shows' }, { key: 'sets', label: 'Sets' }, { key: 'uniqueArtists', label: 'Artists' }, { key: 'badges', label: 'Badges' },
]
const LINKS = [['/profile', 'My Shows'], ['/profile/badges', 'Badges', 'badges'], ['/profile/recap', 'Recap', 'recap']] as const

export type PeriodFigures = ShowStats & { badges: number | null }

/**
 * The member's figures, this year or all time, with the goals they are working towards and the badges they earned last. A goal that counts
 * exactly what a figure counts, over the same time, is written on that figure; every other goal keeps its own line. Without badges
 * the figures take the whole width. Badges that could not be read leave their figure out rather than showing a zero.
 */
export function HomeYear({ year, thisYear, allTime, goals: running, badges }: {
  year: number
  thisYear: PeriodFigures
  allTime: PeriodFigures
  goals: readonly GoalView[]
  /** Null when they could not be read. */
  badges: readonly DashboardBadge[] | null
}) {
  // Hidden goals go on counting; Home then says nothing of them (FT-0384).
  const goals = useFeature('goals') ? running : []
  const badgesOn = useAvailable('badges'), recapOn = useAvailable('recap')
  const [period, setPeriod] = useState<Period>('year')
  const values = period === 'year' ? thisYear : allTime
  const { joined, others } = figureGoals(goals, values, period, year)
  const figures = FIGURES.flatMap(({ key, label }) => { const value = values[key]; return value === null || (key === 'badges' && !badgesOn) ? [] : [{ key, label, value, goal: joined.get(key) }] })
  const festivalDays = values.festivalDays

  return (
    <section className="home-year" aria-labelledby="home-year-title">
      <SectionHeader id="home-year-title" title={period === 'year' ? `Your ${year}` : 'All time'} href="/profile" linkLabel="My Shows" secondaryHref={recapOn ? '/profile/recap' : undefined} secondaryLabel="Recap"
        note={<InfoPopover label="How these are counted">
          Shows are the ones you marked Went. Every show of a festival counts{festivalDays > 0 && `, here over ${festivalDays.toLocaleString('en-US')} festival ${festivalDays === 1 ? 'day' : 'days'}`}.{badgesOn && ' Badges count by the year they were achieved; in one year, only the highest tier of each track counts.'}
        </InfoPopover>}>
        <SegmentedControl label="Period" value={period} onValueChange={setPeriod}
          options={[{ value: 'year', label: 'This year' }, { value: 'all', label: 'All time' }]} />
      </SectionHeader>

      <div className="home-year-body">
        <div className="home-year-main">
          <dl className="home-figures" aria-live="polite">
            {figures.map(({ key, label, value, goal }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{value.toLocaleString('en-US')}{goal && <small> of {goal.target.toLocaleString('en-US')}</small>}</dd>
                {goal && <dd className="home-figure-bar"><ProgressBar value={goal.current} max={goal.target} size="sm" label={goalTitle(goal, goal.artist_name)} /></dd>}
              </div>
            ))}
          </dl>
          {goals.length > 0 && (
            <div className="home-goals">
              {others.length > 0 && (
                <ul>
                  {others.map((goal) => (
                    <li key={goal.id}>
                      <span>{goalTitle(goal, goal.artist_name)}</span>
                      <span className="goal-figure">{goal.current.toLocaleString('en-US')} of {goal.target.toLocaleString('en-US')}</span>
                      <ProgressBar value={goal.current} max={goal.target} size="sm" decorative />
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/profile/goals" className="home-more-link">All goals<ArrowRight aria-hidden="true" /></Link>
            </div>
          )}
        </div>
        {!badgesOn ? null : badges === null
          ? <SectionError title="Could not load your badges" description="Your recent badges could not be loaded." />
          : badges.length > 0 && (
            <ul className="home-medals" aria-label="Recent badges">
              {badges.map((badge) => <Medal key={badge.key} badge={badge} />)}
            </ul>
          )}
      </div>

      <nav className="home-year-links" aria-label="Your history">
        {LINKS.filter(([, , feature]) => feature === undefined || (feature === 'badges' ? badgesOn : recapOn)).map(([href, label]) => <Link key={href} href={href}>{label}<ArrowRight aria-hidden="true" /></Link>)}
      </nav>
    </section>
  )
}

function Medal({ badge }: { badge: DashboardBadge }) {
  const date = badge.achievedOn ?? badge.earnedAt
  return (
    <li>
      <Link href="/profile/badges" prefetch={false}>
        {badge.secret
          ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={72} />
          : <AchievementMedal artKey={badge.artworkKey} size={72} />}
        <b>{badge.name}</b>
        {badge.isNew ? <span className="home-badge-new">New</span> : <time dateTime={date}>{formatBadgeMonth(date)}</time>}
      </Link>
    </li>
  )
}
