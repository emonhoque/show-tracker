'use client'

import { useId, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ChevronDown } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { isCompactCardSurfaceClick } from '@/lib/compact-show-card'
import { ShowDay, groupReach } from '@/components/ShowDay'
import { SeriesArtwork } from '@/components/SeriesArtwork'
import { seriesArtwork, seriesAttendanceLine, seriesCountLabel, seriesTypeLabel, summarizeSeries } from '@/lib/series'
import { offDates } from '@/lib/show-lifecycle-text'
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
  filtered?: boolean
  /** The group also has dates on the other tab (a festival in progress). */
  split?: boolean
}

/**
 * A collapsed-by-default card for a series with two or more matching dates on the Shows list (DEC-130). The header
 * names the series (a link to its page), summarises its matching dates and expands to the existing show cards.
 */
export function SeriesCard({ series, shows, expanded, onExpandedChange, renderShow, isPast, filtered, split }: SeriesCardProps) {
  const bodyId = useId()
  const summary = summarizeSeries(shows)
  const yours = seriesAttendanceLine(series.type, shows, isPast, filtered || split)
  const typeLabel = seriesTypeLabel(series.type)
  const countLabel = seriesCountLabel(series.type, shows, filtered)
  const before = [typeLabel, countLabel].filter(Boolean).join(' · ')
  const after = [offDates(shows), summary.places, yours].filter(Boolean).join(' · ')
  return (
    <section className="series-card" aria-label={`${series.name}, ${typeLabel.toLowerCase()}`} id={`series-${series.id}`} data-expanded={expanded ? '' : undefined}>
      {/* The whole header toggles the dates (FC-050), as a Compact show card's surface does (DEC-070): the artwork, the
          details and the space around them. The chevron stays the keyboard control with aria-expanded and handles its own
          click, and the series name stays a link to the series page, so neither toggles twice. */}
      <div className="series-card-header" onClick={(event) => {
        if (isCompactCardSurfaceClick(event)) onExpandedChange(!expanded)
      }}>
        <div className="show-lead">
          <ShowDay dateTime={shows[0].date_time} venueZone={shows[0].venue_time_zone} time={groupReach(shows[0], shows[shows.length - 1])} />
          <SeriesArtwork src={seriesArtwork(series, shows)} />
        </div>
        <div className="min-w-0">
          {/* Under the Shows list's month heading (h2); its dates are h4 (ListedShowCard). */}
          <h3 className="series-card-title">
            <Link href={seriesPath(series)} className="series-card-link" prefetch={false}>{series.name}</Link>
          </h3>
          <p className="series-card-meta">{before}{summary.span && <span className="series-card-span"> · {summary.span}</span>}{after && ` · ${after}`}</p>
        </div>
        <ActionButton type="button" iconOnly aria-expanded={expanded} aria-controls={bodyId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${series.name}, ${countLabel}`}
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
