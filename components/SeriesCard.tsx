'use client'

import { useId, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { SeriesArtwork } from '@/components/SeriesArtwork'
import { seriesArtwork, summarizeSeries } from '@/lib/series'
import { seriesPath } from '@/lib/show-share'
import type { SeriesRef, Show } from '@/lib/types'

interface SeriesCardProps {
  series: SeriesRef
  /** The series' dates that match the current tab, search and filters, in display order. */
  shows: Show[]
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  /** Renders one date: the Shows page passes its normal interactive ShowCard, so no card logic is repeated here. */
  renderShow: (show: Show) => ReactNode
  isPast: boolean
}

/**
 * A collapsed-by-default card for a series with two or more matching dates on the Shows list (DEC-130). The header
 * names the series (a link to its page), summarises its matching dates and expands to the existing show cards.
 */
export function SeriesCard({ series, shows, expanded, onExpandedChange, renderShow, isPast }: SeriesCardProps) {
  const bodyId = useId()
  const summary = summarizeSeries(shows)
  const yours = isPast
    ? summary.attended > 0 ? `You attended ${summary.attended}` : null
    : summary.goingUpcoming > 0 ? `You’re going to ${summary.goingUpcoming}` : null
  const meta = [`${summary.count} dates`, summary.span, summary.places, yours].filter(Boolean).join(' · ')
  return (
    <section className="series-card" aria-label={`${series.name}, series`} id={`series-${series.id}`} data-expanded={expanded ? '' : undefined}>
      <div className="series-card-header">
        <SeriesArtwork src={seriesArtwork(series, shows)} />
        <div className="min-w-0">
          <h2 className="series-card-title">
            <Link href={seriesPath(series.id)} className="series-card-link">{series.name}</Link>
          </h2>
          <p className="series-card-meta">{meta}</p>
        </div>
        <ActionButton type="button" iconOnly aria-expanded={expanded} aria-controls={bodyId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${series.name}, ${summary.count} dates`}
          onClick={() => onExpandedChange(!expanded)}>
          <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
        </ActionButton>
      </div>
      <div id={bodyId} className="series-card-body" hidden={!expanded}>
        {expanded && shows.map((show) => <div key={show.id}>{renderShow(show)}</div>)}
      </div>
    </section>
  )
}
