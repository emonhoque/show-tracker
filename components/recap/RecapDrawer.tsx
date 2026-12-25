'use client'

// The period's medals as an open drawer of the Badges cabinet (FT-0186): the year's own lining and earned medals only,
// the chosen one named underneath. A way in, not a second badge browser: the link opens the same drawer on Badges. It
// reads the collection without acknowledging anything, and a new medal's reveal never happens here.
import { useState, type CSSProperties } from 'react'
import Link from '@/components/PressLink'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { formatAchievedOn, formatRecorded } from '@/components/achievements/format'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { drawerTones, yearKind } from '@/lib/achievements/cabinet'
import type { SecretArtwork } from '@/lib/achievements/image'
import { accomplishment, artworkKeyOf, collectionTotals, profileEntries, recapAwards, secretArtworkOf, type Award } from '@/lib/achievements/present'
import type { RecapPeriod } from '@/lib/recap-stats'
import { InlineError, listNames, plural, SectionHead, type Load } from './RecapParts'
import '@/components/achievements/cabinet.css'

const MEDALS = 12
const MEDALS_PHONE = 8

interface Medal {
  id: string
  name: string
  text: string
  artworkKey: string
  secret: boolean
  secretArtwork?: SecretArtwork
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)
const earnedOn = (award: Award) => (award.achievedOn ? `Achieved ${formatAchievedOn(award.achievedOn)}.` : `Recorded ${formatRecorded(award.recordedAt)}.`)
const describe = (award: Award) => sentence(award.tier ? accomplishment(award) : award.description)

/** The year's medals as the cabinet's year drawer lays them: the highest tier of a track, the most prestigious first. */
const medalsOfYear = (awards: readonly Award[], year: number): Medal[] => recapAwards(awards, year).map((award) => ({
  id: award.id, name: award.name, text: `${describe(award)} ${earnedOn(award)}`,
  artworkKey: artworkKeyOf(award), secret: !!award.secret, secretArtwork: secretArtworkOf(award),
}))

/** The whole collection: one medal per achievement, a yearly one with its years. */
const medalsOfAll = (awards: readonly Award[]): Medal[] => profileEntries(awards).map((entry) => {
  const held = awards.find((award) => (award.secret ? award.key : award.concept ?? award.key) === entry.id && award.name === entry.name)
  const when = entry.years.length ? `Earned in ${listNames([...entry.years].reverse().map(String))}.` : held ? earnedOn(held) : ''
  return { id: entry.id, name: entry.name, text: `${sentence(entry.description)} ${when}`.trim(), artworkKey: entry.artworkKey, secret: entry.secret, secretArtwork: entry.secretArtwork }
})

export function RecapDrawer({ period, load, onRetry, quiet = false }: {
  period: RecapPeriod
  load: Load<Award[]>
  onRetry: () => void
  /** A period without shows says nothing about badges when it has none. */
  quiet?: boolean
}) {
  const [all, setAll] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const lifetime = period === 'all'
  const awards = load.state === 'ready' ? load.data : []
  const medals = lifetime ? medalsOfAll(awards) : medalsOfYear(awards, period)
  if (quiet && load.state !== 'error' && medals.length === 0) return null
  const medal = medals.find((entry) => entry.id === chosen) ?? medals[0]
  const totals = lifetime ? collectionTotals(awards) : null
  const note = medals.length === 0 ? undefined
    : totals ? `${totals.discovered} of ${totals.conceptTotal} achievements, ${totals.tiers} of ${totals.tierTotal} tiers${totals.secretsDiscovered ? `, ${plural(totals.secretsDiscovered, 'secret')}` : ''}`
      : plural(medals.length, 'medal')
  return (
    <section className="recap-block" aria-labelledby="recap-badges">
      <SectionHead id="recap-badges" title={lifetime ? 'Your badges' : `Earned in ${period}`} note={note} action={
        <Link href={lifetime || medals.length === 0 ? '/profile/badges' : `/profile/badges?year=${period}`} className="recap-link recap-panel-link">
          {lifetime || medals.length === 0 ? 'Open the Cabinet' : `Open the ${period} drawer`}
        </Link>
      } />
      {load.state === 'loading' ? <Skeleton className="h-40 rounded-card" /> : load.state === 'error' ? (
        <InlineError what="badges" onRetry={onRetry} />
      ) : !medal ? (
        <p className="recap-footnote">{lifetime ? 'No badges earned yet.' : `No badges earned in ${period}.`}</p>
      ) : (
        <div className="cab recap-drawer">
          <div className="cab-drawer" style={drawerTones(yearKind(lifetime ? null : period)) as CSSProperties}>
            <div className="cab-felt">
              <ul className="recap-wells" data-all={all ? '' : undefined} aria-label={lifetime ? 'Your achievements' : `Badges earned in ${period}`}>
                {(all ? medals : medals.slice(0, MEDALS)).map((entry) => (
                  <li key={entry.id}>
                    <button type="button" className="cab-well" aria-pressed={entry === medal} aria-label={entry.name} onClick={() => setChosen(entry.id)}>
                      {entry.secret
                        ? <AchievementMedal secret="earned" secretArtwork={entry.secretArtwork} size={72} />
                        : <AchievementMedal artKey={entry.artworkKey} size={72} />}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="recap-drawer-text" aria-live="polite">
                <b>{medal.name}</b>{medal.secret && <span className="recap-drawer-secret">secret</span>}
                <span className="cab-sub">{medal.text}</span>
              </p>
              {medals.length > MEDALS_PHONE && (
                <Button variant="outline" size="sm" className="recap-drawer-more" data-phone={medals.length <= MEDALS ? '' : undefined}
                  aria-expanded={all} onClick={() => setAll((value) => !value)}>
                  {all ? 'Show fewer' : `Show all ${medals.length}`}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
