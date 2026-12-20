'use client'

import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { awardDateLine } from '@/components/achievements/format'
import { FigureGroup } from '@/components/ui/figure-group'
import { accomplishment, artworkKeyOf, type Award, type CollectionTotals, type ConceptView } from '@/lib/achievements/present'
import { useMediaQuery } from '@/lib/hooks/browser-state'

/**
 * The top of the Badges page, laid out like the artist, venue, member and show pages: one softly tinted masthead (the
 * theme's own accent, since a collection has no poster), the member's latest medal beside what it was for, and the four
 * measures along the foot as a tinted band. Nothing here is a percentage; a measure is a count, or a count of a total.
 */
export function CollectionMasthead({ totals, latest, newCount, fallbackArtKey }: {
  totals: CollectionTotals
  /** The most recently recorded award, if there is one. */
  latest: Award | null
  /** Awards the member has not seen yet. */
  newCount: number
  /** The medal shown, locked, before anything is earned. */
  fallbackArtKey: ConceptView['artworkKey'] | null
}) {
  const wide = useMediaQuery('(min-width: 640px)')
  const size = wide ? 96 : 72
  return (
    <header className="ach-masthead" aria-labelledby="ach-masthead-heading">
      <div className="ach-masthead-main">
        {latest ? (
          latest.secret
            ? <AchievementMedal secret="earned" secretArtwork={latest.secret} size={size} loading="eager" />
            : <AchievementMedal artKey={artworkKeyOf(latest)} size={size} loading="eager" />
        ) : fallbackArtKey ? (
          <AchievementMedal artKey={fallbackArtKey} state="locked" size={size} loading="eager" />
        ) : null}
        <div className="ach-masthead-info">
          <h2 id="ach-masthead-heading" className="ach-masthead-title">Your badges</h2>
          {latest ? (
            <>
              <p className="ach-masthead-lead">
                <span>Latest</span>
                <b>{latest.name}</b>
              </p>
              <p className="ach-masthead-meta">
                {accomplishment(latest)} · {awardDateLine(latest)}
              </p>
            </>
          ) : (
            <p className="ach-masthead-meta">Nothing earned yet. Go to a show and the first one lands here.</p>
          )}
          {newCount > 0 && <p><span className="ach-new">{newCount} new</span></p>}
          {totals.conceptTotal > 0 && (
            <div className="ach-masthead-progress">
              <p className="ach-masthead-progress-label" id="ach-progress-label">
                <span>Achievements discovered</span>
                <b>{totals.discovered} of {totals.conceptTotal}</b>
              </p>
              <div className="ach-masthead-bar" role="progressbar" aria-labelledby="ach-progress-label"
                aria-valuemin={0} aria-valuemax={totals.conceptTotal} aria-valuenow={totals.discovered}
                aria-valuetext={`${totals.discovered} of ${totals.conceptTotal}`}>
                <span style={{ width: `${Math.min(100, (totals.discovered / totals.conceptTotal) * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="ach-masthead-figures">
        <FigureGroup
          className="ach-masthead-group"
          figures={[
            { label: 'Achievements discovered', value: <>{totals.discovered}<small>/{totals.conceptTotal}</small></> },
            { label: 'Awards earned', value: totals.awards },
            { label: 'Milestone tiers', value: <>{totals.tiers}<small>/{totals.tierTotal}</small></> },
            { label: 'Secrets discovered', value: totals.secretsDiscovered },
          ]}
        />
      </div>
    </header>
  )
}
