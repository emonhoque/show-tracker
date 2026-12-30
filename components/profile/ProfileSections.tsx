'use client'

import { useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ChevronRight } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { shownSections, type PROFILE_SECTIONS } from '@/components/ProfileTabs'
import { featureVisible } from '@/lib/features'
import { TALLY_DARK_GROUND, TALLY_STROKES, TALLY_STROKE_WIDTH } from '@/lib/brand/tally'
import { sectionFact, type ProfileSummaries, type SectionKey } from '@/lib/profile-overview'
import '@/components/ui/identity-row.css'
import './profile-sections.css'

type Section = (typeof PROFILE_SECTIONS)[number]

/**
 * The member's sections on phones (FT-0374): each with its own picture and one current fact, above My Shows on the Profile page.
 * From 760px the Profile tabs do this and the list is not shown. The rows are complete links before their facts arrive and
 * keep their height when they do, so the list can be used at once and Back finds it where it was.
 */
export function ProfileSections({ summaries, loading = false, preview }: {
  summaries: ProfileSummaries | null
  loading?: boolean
  /** The development UI Kit draws the list without leaving the page. */
  preview?: boolean
}) {
  const { choices, off } = useFeatures()
  // Cards the member has put out of sight are not counted under Studio either.
  const own = summaries && !featureVisible(choices, 'journal') ? { ...summaries, journal: null } : summaries
  return (
    <nav aria-label="Profile sections" className="profile-sections">
      <ul className="identity-rows">
        {shownSections(choices, off).map((section) => {
          if (!('key' in section)) return null
          const fact = own ? sectionFact(section.key, own) : null
          return (
            <li key={section.href}>
              <Link href={preview ? '#' : section.href} className="identity-row profile-section" data-section={section.key}
                onClick={preview ? (event) => event.preventDefault() : undefined}>
                <span className="profile-section-art" aria-hidden="true"><SectionArt section={section} summaries={summaries} /></span>
                <span className="identity-row-text">
                  <span className="identity-row-title">{section.key === 'passport' ? 'Concert Passport' : section.label}</span>
                  {(fact || loading) && <span className="identity-row-meta" data-waiting={fact ? undefined : ''}>{fact}</span>}
                </span>
                <ChevronRight aria-hidden="true" />
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function SectionArt({ section, summaries }: { section: Extract<Section, { key: SectionKey }>; summaries: ProfileSummaries | null }) {
  const Icon = section.icon
  const icon = <span className="profile-section-icon"><Icon /></span>
  switch (section.key) {
    case 'passport': return <PassportCover />
    case 'badges': {
      const latest = summaries?.badges?.latest
      if (!latest) return icon
      return latest.secret ? <AchievementMedal secret="earned" secretArtwork={latest.artwork} size={40} loading="eager" /> : <AchievementMedal artKey={latest.artKey} size={40} loading="eager" />
    }
    case 'goals': {
      const goals = summaries?.goals
      if (!goals || goals.count === 0) return icon
      return <GoalRing part={goals.next ? goals.next.current / goals.next.target : goals.reached / goals.count} />
    }
    case 'bucketList': return <Photo src={summaries?.bucketList?.image} round>{icon}</Photo>
    case 'recap': return <Photo src={summaries?.recap?.image}>{icon}</Photo>
    case 'merch': return <Photo src={summaries?.merch?.image}>{icon}</Photo>
    case 'studio':
    case 'journal': // its cards are private pictures: the list, which may stay on the device, shows none of them
    case 'spending': return icon
  }
}

function Photo({ src, round, children }: { src?: string | null; round?: boolean; children: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!src || failed === src) return children
  // eslint-disable-next-line @next/next/no-img-element -- external or blob artwork with a local fallback, as in IdentityThumb
  return <img src={src} alt="" referrerPolicy="no-referrer" draggable={false} data-round={round ? '' : undefined} onError={() => setFailed(src)} />
}

function GoalRing({ part }: { part: number }) {
  return (
    <svg viewBox="0 0 44 44" className="profile-section-ring">
      <circle cx="22" cy="22" r="17" pathLength={100} />
      {part > 0 && <circle cx="22" cy="22" r="17" pathLength={100} data-done="" strokeDasharray={`${Math.min(100, part * 100)} 100`} transform="rotate(-90 22 22)" />}
    </svg>
  )
}

/** The Passport's closed cover in small: its leather, its foil and the application's mark, the same in every theme. */
function PassportCover() {
  return (
    <svg viewBox="0 0 32 44" className="profile-section-cover">
      <rect width="32" height="44" rx="2.5" data-part="leather" />
      <rect width="2" height="44" data-part="spine" />
      <circle cx="17" cy="17" r="9.5" data-part="foil" />
      <g transform="translate(10.6 10.4) scale(.13)">
        {TALLY_STROKES.map(({ id, from, to }) => (
          <line key={id} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={TALLY_DARK_GROUND[id]} strokeWidth={TALLY_STROKE_WIDTH + 1.5} strokeLinecap="round" />
        ))}
      </g>
      <path d="M10 32.5h14M12 36.5h10" data-part="foil" />
    </svg>
  )
}
