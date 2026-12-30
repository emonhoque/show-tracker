'use client'

import { useId, useState, type CSSProperties } from 'react'
import Link from '@/components/PressLink'
import { formatInTimeZone } from 'date-fns-tz'
import { Pencil } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { ProfileCardButton } from '@/components/profile-card/ProfileCardButton'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import type { MemberProfileBadge, MemberProfileData } from '@/lib/member-profile-read'
import { settingsHref } from '@/lib/settings-sections'
import { zoneOfShow } from '@/lib/show-calendar'

export function ProfileMedal({ badge, size }: { badge: MemberProfileBadge; size: 56 | 72 }) {
  return badge.secret
    ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={size} />
    : <AchievementMedal artKey={badge.artworkKey} size={size} loading={size === 72 ? 'eager' : 'lazy'} />
}

const Count = ({ value, one, many }: { value: number; one: string; many: string }) => (
  <><b>{value.toLocaleString('en-US')}</b> {value === 1 ? one : many}</>
)

/** The letters of a name's longest word; a line may also break after a hyphen. */
const longestWord = (name: string) => Math.max(1, ...name.split(/\s+|(?<=-)/).map((word) => [...word].length))

/** Who the member is: photo, name, their own words, what they have been to in one sentence, and three achievements. */
export function MemberIntro({ data, isOwner, note }: { data: MemberProfileData; isOwner: boolean; note?: string }) {
  const { profile, totals, badges, unavailable } = data
  const profileCard = useAvailable('profile_card')
  return (
    <header className="member-intro">
      <Avatar name={profile.displayName} url={profile.avatarUrl} size={148} />
      <div className="member-name">
        <h1 style={{ '--name-word': longestWord(profile.displayName) } as CSSProperties}>{profile.displayName}</h1>
        {(profile.username || profile.pronouns) && (
          <p className="member-meta">
            {profile.username && `@${profile.username}`}
            {profile.username && profile.pronouns && ' · '}
            {/* Plain text in the member's own words (V2.1 Task 8); bdi keeps right-to-left or mixed text from reordering what is around it. */}
            {profile.pronouns && <bdi className="member-pronouns">{profile.pronouns}</bdi>}
          </p>
        )}
      </div>
      {isOwner && (
        <div className="member-edit">
          <Button asChild variant="outline" size="icon">
            <Link href={settingsHref('account')} title="Edit profile in Settings">
              <Pencil aria-hidden="true" /><span className="sr-only">Edit profile in Settings</span>
            </Link>
          </Button>
        </div>
      )}
      <div className="member-about">
        {profile.bio && <p className="member-bio">{profile.bio}</p>}
        <p className="member-facts">
          {unavailable.includes('shows') ? 'Attendance could not be loaded right now.' : totals.shows === 0 ? 'No shows yet' : (
            <>
              <Count value={totals.shows} one="show" many="shows" />, <Count value={totals.artists} one="artist" many="artists" />,{' '}
              <Count value={totals.venues} one="venue" many="venues" />
              {totals.firstAttended && <> since {formatInTimeZone(totals.firstAttended, zoneOfShow(totals.firstZone), 'MMMM yyyy')}</>}
            </>
          )}
        </p>
        {isOwner && profileCard && <ProfileCardButton />}
        {note && <p className="member-quiet">{note}</p>}
      </div>
      {badges.featured.length > 0 && <FeaturedMedals badges={badges.featured} />}
    </header>
  )
}

/** Three medals (lib/achievements/featured.ts). Pressing one says what it is for, one at a time. */
function FeaturedMedals({ badges }: { badges: readonly MemberProfileBadge[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const detailId = useId()
  const shown = badges.find((badge) => badge.id === open)
  return (
    <div className="member-medals">
      <ul aria-label="Featured badges">
        {badges.map((badge) => (
          <li key={badge.id}>
            <button type="button" aria-expanded={open === badge.id} aria-controls={detailId} onClick={() => setOpen(open === badge.id ? null : badge.id)}>
              <ProfileMedal badge={badge} size={72} />
              <span>{badge.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <p id={detailId} className="member-quiet" aria-live="polite">
        {shown && <>{shown.description}{shown.years.length > 0 && ` ${shown.years.join(', ')}`}</>}
      </p>
    </div>
  )
}
