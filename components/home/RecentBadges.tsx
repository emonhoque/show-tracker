import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { formatEarnedDate } from '@/lib/dashboard/format'
import type { DashboardBadge } from '@/lib/dashboard/types'

/**
 * Earned awards only: the data layer reads the member's own earned rows, so nothing unearned can appear. The date is
 * the achievement date when it was recorded with the award, otherwise the recorded date, labelled as such.
 */
export function RecentBadges({ badges }: { badges: DashboardBadge[] }) {
  if (badges.length === 0) return <p className="home-quiet">Badges you earn will show up here.</p>
  return (
    <ul className="home-list home-badge-showcase">
      {badges.map((badge) => (
        <li key={badge.key} className="home-badge-row home-badge-tile">
          {badge.secret
            ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={72} />
            : <AchievementMedal artKey={badge.artworkKey} size={72} />}
          <span className="home-row-body">
            <span className="home-row-title">
              {badge.name}
              {badge.isNew && <span className="home-badge-new">New</span>}
            </span>
            <span className="home-row-date">
              {badge.achievedOn
                ? <>Achieved <time dateTime={badge.achievedOn}>{formatEarnedDate(badge.achievedOn)}</time></>
                : <>Recorded <time dateTime={badge.earnedAt}>{formatEarnedDate(badge.earnedAt)}</time></>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}
