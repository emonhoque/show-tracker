'use client'

import { useState } from 'react'
import { AchievementDetail, type DetailSubject } from '@/components/achievements/AchievementDetail'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AchievementReveal } from '@/components/achievements/AchievementReveal'
import { Cabinet } from '@/components/achievements/Cabinet'
import { CollectionHeader } from '@/components/achievements/CollectionHeader'
import { UnlockNotice } from '@/components/achievements/UnlockNotice'
import '@/components/achievements/achievements.css'
import '@/components/achievements/cabinet.css'
import { Button } from '@/components/ui/button'
import { closestToEarning, conceptViews, notificationItems, toAwards, type Award, type AwardRow } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'
import type { QualifyingRecords } from '@/lib/achievements/qualifying'
import type { ProgressFigures } from '@/lib/achievements/rules'

/*
 * MAINT-12 achievements with made-up awards: the real medals, header, cabinet, detail, reveal and unlock notice. Nothing here
 * calls an API or reads a member's records. The secret shown is a placeholder, never a real secret definition.
 */

const SHOW_A = '00000000-0000-4000-8000-00000000000a'
const SHOW_B = '00000000-0000-4000-8000-00000000000b'
const VENUE = '00000000-0000-4000-8000-00000000000c'
const ARTIST_A = '00000000-0000-4000-8000-00000000000d'
const ARTIST_B = '00000000-0000-4000-8000-00000000000e'
const SHOW_C = '00000000-0000-4000-8000-00000000000f'
const lateShows = Array.from({ length: 8 }, (_, index) => ({
  id: `00000000-0000-4000-8001-${String(index + 1).padStart(12, '0')}`,
  label: index === 0 ? 'A late show with a long title that wraps on narrow screens' : `Late set ${index + 1}`,
  detail: `2025-10-${String(index + 1).padStart(2, '0')}`,
  href: '#',
}))

const v1 = (achievedOn: string, evidence: Record<string, unknown> = {}) => ({ v: 1, achievedOn, evidence, rule: 1, origin: 'badges' })

const rows: AwardRow[] = [
  { badge_key: 'first_show', scope_year: null, unlocked_at: '2024-03-02T03:10:00Z' },
  { badge_key: 'shows_5', scope_year: null, unlocked_at: '2024-08-11T02:00:00Z' },
  { badge_key: 'shows_10', scope_year: null, unlocked_at: '2026-04-19T03:00:00Z', metadata: v1('2026-04-18', { shows: [SHOW_A] }) },
  { badge_key: 'venue_regular', scope_year: 2024, unlocked_at: '2024-10-04T03:00:00Z' },
  { badge_key: 'venue_regular', scope_year: 2025, unlocked_at: '2025-10-04T03:00:00Z' },
  { badge_key: 'venue_regular', scope_year: 2026, unlocked_at: '2026-06-21T03:00:00Z', metadata: v1('2026-06-20', { venue: VENUE, shows: [SHOW_C] }) },
  { badge_key: 'back_to_back', scope_year: 2024, unlocked_at: '2024-09-01T03:00:00Z' },
  { badge_key: 'night_owl', scope_year: 2026, unlocked_at: '2026-11-08T05:00:00Z', metadata: v1('2026-11-08', { shows: [SHOW_B] }) },
  { badge_key: 'night_owl', scope_year: 2025, unlocked_at: '2025-10-02T03:00:00Z' },
  { badge_key: 'artist_devotee', scope_year: null, unlocked_at: '2025-10-04T03:00:00Z' },
]
const awards = toAwards(rows)

const figures: ProgressFigures = {
  shows: 17, artists: 31, venues: 9, cities: 4, countries: 2, bestPair: 3, crew: 4, bestArtist: 3, merchItems: 2, signedItems: 0, merchArtists: 2,
  year: { year: 2026, shows: 9, bestArtist: 2, headliners: 6, localShows: 3, bestVenue: 5, cities: 2, bestCity: 6, weekendShows: 2, months: 7, members: 3, monthRun: 2, dateRun: 2, weekShows: 2 },
}
const concepts = conceptViews(awards, figures)
const concept = (id: string) => concepts.find((c) => c.id === id)!

const evidence: EvidenceLabels = {
  [SHOW_A]: { label: 'Example Artist at The Sample Room', detail: '2026-04-18', href: '#' },
  [SHOW_B]: { label: 'Another Artist at The Sample Room', detail: '2026-11-08', href: '#' },
  [SHOW_C]: { label: 'Example Artist at The Sample Room', detail: '2026-06-20', href: '#' },
  [VENUE]: { label: 'The Sample Room', href: '#' },
  [ARTIST_A]: { label: 'Example Artist', href: '#' },
  [ARTIST_B]: { label: 'Another Artist', href: '#' },
  ...Object.fromEntries(lateShows.map(({ id, ...label }) => [id, label])),
}

const qualifying: QualifyingRecords = {
  'artist_devotee|': [{ kind: 'artist', id: ARTIST_A, count: 8 }, { kind: 'artist', id: ARTIST_B, count: 5 }],
  'venue_regular|2025': [{ kind: 'venue', id: VENUE, count: 7 }],
  'night_owl|2025': lateShows.map(({ id }) => ({ kind: 'shows', id })),
}

const secretAwards = toAwards(
  [{ badge_key: 'secret_kit_placeholder', scope_year: null, unlocked_at: '2026-05-01T02:00:00Z', metadata: v1('2026-04-30') }],
  new Map([['secret_kit_placeholder', { kind: 'artist' as const, name: 'Placeholder Secret', description: 'Saw the made-up artist live.' }]]),
)

const next = closestToEarning(concepts, 1)[0]
const revealed = concept('night_owl').editions[0]
const notices = notificationItems(awards.filter((award) => award.achievedOn))

export function AchievementSpecimens() {
  const [subject, setSubject] = useState<DetailSubject | null>(null)
  const [open, setOpen] = useState<string | null>('milestones')
  const [arriving, setArriving] = useState<Award | null>(null)
  const [revealing, setRevealing] = useState(false)
  const [noticeCount, setNoticeCount] = useState<1 | 3 | 0>(1)
  const sizes = [40, 48, 72, 160] as const

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">Medal states at 40, 48, 72 and 160 px: earned tier, locked tier, earned secret and the anonymous locked secret. The artwork is identical in every theme.</p>
        {sizes.map((size) => (
          <div key={size} className="flex flex-wrap items-end gap-4">
            <span className="w-14 text-xs text-muted-foreground">{size} px</span>
            <AchievementMedal artKey="shows_10" size={size} label="Double Digits, earned" />
            <AchievementMedal artKey="shows_100" state="locked" size={size} label="Century, locked" />
            <AchievementMedal artKey="diverse_taste_1000" size={size} label="Sound Archivist, earned" />
            <AchievementMedal secret="earned" size={size} label="Earned secret" />
            <AchievementMedal secret="locked" size={size} label="Secret, still hidden" />
          </div>
        ))}
      </div>

      <div className="cab">
        <CollectionHeader
          totals={{ awards: awards.length, discovered: 6, conceptTotal: 39, tiers: 3, tierTotal: 34, secretsDiscovered: 1 }}
          latest={concept('night_owl').editions[0]}
          next={next}
          onLatest={() => setSubject({ kind: 'concept', concept: concept('night_owl') })}
          onNext={() => setSubject({ kind: 'concept', concept: next.concept, select: next.artworkKey })}
        />
        <Cabinet
          by="kind"
          query=""
          status="all"
          concepts={concepts}
          secrets={{ earned: secretAwards, hidden: 4 }}
          awards={awards}
          newIds={new Set(['night_owl|2026'])}
          open={open}
          onOpen={setOpen}
          onConcept={(opened, tier) => setSubject({ kind: 'concept', concept: opened, select: tier })}
          onAward={() => setSubject({ kind: 'secret', awards: secretAwards })}
          arriving={arriving}
          onArrived={() => setArriving(null)}
        />
      </div>

      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">The reveal of a new award covers the screen and belongs to the Badges page only.</p>
        <Button size="sm" variant="outline" className="w-fit" onClick={() => setRevealing(true)}>Reveal a medal</Button>
      </div>

      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setNoticeCount(1)}>One award</Button>
          <Button size="sm" variant="outline" onClick={() => setNoticeCount(3)}>Several awards</Button>
        </div>
        {noticeCount > 0 && (
          <UnlockNotice
            items={noticeCount === 1 ? notices.slice(0, 1) : notices}
            onView={() => setNoticeCount(0)}
            onDismiss={() => setNoticeCount(0)}
          />
        )}
      </div>

      <AchievementDetail subject={subject} evidence={evidence} qualifying={qualifying} onClose={() => setSubject(null)} />
      <AchievementReveal
        award={revealed}
        open={revealing}
        remaining={0}
        still={false}
        onSeen={() => {}}
        onKeep={() => { setRevealing(false); setOpen(revealed.category); setArriving(revealed) }}
        onRead={() => { setRevealing(false); setSubject({ kind: 'concept', concept: concept('night_owl'), back: true }) }}
        onKeepAll={() => setRevealing(false)}
        onLeave={() => setRevealing(false)}
      />
    </div>
  )
}
