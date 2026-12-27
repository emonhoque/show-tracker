'use client'

import { ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/form'
import { placeLabel } from '@/lib/place-label'
import type { LoadedPoster } from '@/lib/show-import/client'
import { effectiveVenue, showStart, type ReviewContext } from '@/lib/show-import/review'
import { planWords, type Plan } from '@/lib/show-import/review-state'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { zoneName } from '@/lib/time'
import { formatImportDate, writtenTime } from './words'

/** "Fri, Jun 12, 2027, 8:00 PM", with the time zone where it is not the usual one. */
export function whenWords(ctx: ReviewContext, show: Plan['show']): string {
  const { zone } = effectiveVenue(ctx, show.venue)
  const start = showStart(ctx, show)
  return `${formatImportDate(show.date)}, ${writtenTime(show.time)}${zone && zone !== SHOW_TIME_ZONE && start ? ` (${zoneName(start, zone)})` : ''}`
}

/** Step two of the import review: every show of the package with what is still open. */
export function PackageShows({ ctx, plans, posterFor, onSelect, onReview }: {
  ctx: ReviewContext
  plans: readonly Plan[]
  posterFor: (key: string | null) => LoadedPoster | null
  onSelect: (importIds: readonly string[], selected: boolean) => void
  onReview: (plan: Plan) => void
}) {
  const nothing = (plan: Plan) => plan.do === 'update' && plan.nothing
  const usable = plans.filter((plan) => !nothing(plan))
  const all = usable.length > 0 && usable.every(({ show }) => show.selected)
  return (
    <div className="import-step">
      {usable.length > 3 && (
        <CheckboxField label={`All ${usable.length} shows`} checked={all} onChange={(event) => onSelect(usable.map(({ show }) => show.import_id), event.target.checked)} />
      )}
      <ul className="import-rows">
        {plans.map((plan) => {
          const { show } = plan
          const venue = effectiveVenue(ctx, show.venue)
          const poster = posterFor(show.poster)
          const title = show.title || show.import_id
          const words = planWords(plan)
          return (
            <li key={show.import_id} className="import-row" data-show="" data-off={!show.selected || nothing(plan) || undefined}>
              <CheckboxField className="import-row-check" label={<span className="sr-only">Import {title}</span>} checked={show.selected && !nothing(plan)} disabled={nothing(plan)}
                onChange={(event) => onSelect([show.import_id], event.target.checked)} />
              <span className="import-poster" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL from the package; nothing to optimize */}
                {poster?.url ? <img src={poster.url} alt="" loading="lazy" /> : <ImageOff />}
              </span>
              <div className="import-row-text">
                <strong>{title}</strong>
                <small>{whenWords(ctx, show)}</small>
                <small>{[venue.name, venue.record ? placeLabel(venue.record) : venue.city].filter(Boolean).join(', ')}</small>
                {words.length > 0 && <small className="import-words">{words.map(({ text, tone }) => <span key={text} data-tone={tone}>{text}</span>)}</small>}
              </div>
              <Button variant="outline" size="sm" aria-label={`Review ${title}`} onClick={() => onReview(plan)}>Review</Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
