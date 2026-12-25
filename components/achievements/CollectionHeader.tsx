'use client'

import type { CSSProperties } from 'react'
import { AwardMedal } from '@/components/achievements/AwardMedal'
import { AchievementProgress } from '@/components/achievements/AchievementProgress'
import { MedalPlace, ProgressRing } from '@/components/achievements/MedalPlace'
import { awardDateLine } from '@/components/achievements/format'
import { FigureGroup } from '@/components/ui/figure-group'
import { drawerOf, drawerTones } from '@/lib/achievements/cabinet'
import type { Award, CollectionTotals, NextUpItem } from '@/lib/achievements/present'

/**
 * The top of the Badges page: the four measures, the medal earned last and the one achievement nearest to being earned. One row
 * where the page is wide enough; the measures above the two medals where it is not; on a phone each medal stands above its text.
 * Neither medal leaves a gap when there is none to show.
 */
export function CollectionHeader({ totals, latest, next, onLatest, onNext }: {
  totals: CollectionTotals
  latest: Award | null
  next: NextUpItem | null
  onLatest: () => void
  onNext: () => void
}) {
  const of = (count: number, total: number) => <>{count}<small> of {total}</small></>
  return (
    <header className="cab-head">
      <div className="cab-stats">
        <h2>Your badges</h2>
        <FigureGroup figures={[
          { label: 'Awards', value: totals.awards.toLocaleString('en-US') },
          { label: 'Discovered', value: of(totals.discovered, totals.conceptTotal) },
          { label: 'Milestone tiers', value: of(totals.tiers, totals.tierTotal) },
          { label: 'Secrets', value: totals.secretsDiscovered },
        ]} />
        {!latest && <p className="ach-meta">Nothing earned yet. Go to a show and the first one lands here.</p>}
      </div>
      {(latest || next) && (
        <div className="cab-picks">
          {latest && (
            <section aria-labelledby="cab-latest">
              <h3 id="cab-latest">Recently earned</h3>
              <button type="button" className="cab-pick" aria-haspopup="dialog" onClick={onLatest} style={drawerTones(drawerOf(latest)) as CSSProperties}>
                <span className="cab-pick-medal"><AwardMedal award={latest} size={96} loading="eager" /></span>
                <span className="ach-text">
                  <span className="ach-name">{latest.name}</span>
                  <span className="ach-meta">{latest.description}</span>
                  <span className="ach-meta">{awardDateLine(latest)}</span>
                </span>
              </button>
            </section>
          )}
          {next && (
            <section aria-labelledby="cab-next">
              <h3 id="cab-next">Nearly there</h3>
              <button type="button" className="cab-pick" aria-haspopup="dialog" onClick={onNext} style={drawerTones(next.concept.category) as CSSProperties}>
                <span className="cab-pick-medal cab-well" data-empty=""><MedalPlace artKey={next.artworkKey} /><ProgressRing progress={next.progress} /></span>
                <span className="ach-text">
                  <span className="ach-name">{next.name}</span>
                  {next.trackName && next.trackName !== next.name && <span className="ach-meta">{next.trackName}</span>}
                  <AchievementProgress progress={next.progress} surface="place" />
                </span>
              </button>
            </section>
          )}
        </div>
      )}
    </header>
  )
}
