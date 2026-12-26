'use client'

import { ImageOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { CheckboxField } from '@/components/ui/form'
import type { LoadedPoster } from '@/lib/show-import/client'
import { matchesExistingShow, rowStatus, type RowMatchState, type ShowAssessment, type ShowDraft } from '@/lib/show-import/review'

export type ShowFilter = 'all' | 'ready' | 'review' | 'existing' | 'invalid' | 'duplicates' | 'poster'

export function matchesFilter(filter: ShowFilter, assessment: ShowAssessment | undefined, hasPoster: boolean): boolean {
  if (!assessment) return false
  switch (filter) {
    case 'all': return true
    case 'ready': return assessment.status === 'ready'
    case 'review': return assessment.status === 'review'
    case 'existing': return matchesExistingShow(assessment)
    case 'invalid': return assessment.status === 'invalid' || (assessment.status === 'blocked' && !matchesExistingShow(assessment))
    case 'duplicates': return assessment.unreviewedDuplicates > 0
    case 'poster': return !hasPoster
  }
}

/** "Friday, June 12, 2027" for a YYYY-MM-DD calendar date (no time zone conversion: it is already the venue's date). */
export function formatImportDate(date: string): string {
  const parsed = new Date(date + 'T12:00:00Z')
  if (Number.isNaN(parsed.getTime())) return date || 'No date'
  return parsed.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatImportTime(time: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time.trim())
  if (!match) return time ? time : 'No time'
  const hours = Number(match[1])
  return `${((hours + 11) % 12) + 1}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`
}

export function ShowList({ shows, assessments, posterFor, venueFor, filter, onFilter, counts, onToggle, onSelectReady, onClearSelection, onEdit, matchFor, matchStateFor, canMatch, onMatch, onAcceptSafe }: {
  shows: readonly ShowDraft[]
  assessments: ReadonlyMap<string, ShowAssessment>
  posterFor: (show: ShowDraft) => LoadedPoster | null
  venueFor: (show: ShowDraft) => string
  filter: ShowFilter
  onFilter: (filter: ShowFilter) => void
  counts: Record<ShowFilter, number>
  onToggle: (importId: string, selected: boolean) => void
  onSelectReady: () => void
  onClearSelection: () => void
  onEdit: (importId: string, opener: HTMLButtonElement) => void
  matchFor: (show: ShowDraft) => string
  matchStateFor: (show: ShowDraft) => RowMatchState
  canMatch: (show: ShowDraft) => boolean
  onMatch: (importId: string, opener: HTMLButtonElement) => void
  onAcceptSafe: () => void
}) {
  const visible = shows.filter((show) => matchesFilter(filter, assessments.get(show.import_id), Boolean(posterFor(show))))
  const selected = shows.filter((show) => show.selected).length
  const filters: Array<[ShowFilter, string]> = [
    ['all', 'All'], ['ready', 'Ready'], ['review', 'Needs review'], ['existing', 'Existing shows'], ['invalid', 'Invalid'], ['duplicates', 'Possible duplicates'], ['poster', 'Missing poster'],
  ]

  return (
    <section className="import-shows" aria-labelledby="import-shows-heading">
      <div className="import-section-head">
        <h2 id="import-shows-heading" className="import-section-title" tabIndex={-1}>Shows</h2>
        <p className="import-muted" role="status">{selected} of {shows.length} selected for import</p>
      </div>
      <ChipGroup label="Filter shows" scroll>
        {filters.map(([key, label]) => (
          <FilterChip key={key} selected={filter === key} count={counts[key]} onClick={() => onFilter(key)}>{label}</FilterChip>
        ))}
      </ChipGroup>
      <div className="import-actions">
        <Button variant="outline" size="sm" onClick={onSelectReady} disabled={counts.ready === 0}>Select ready to create</Button>
        <Button variant="outline" size="sm" onClick={onAcceptSafe} disabled={!shows.some(canMatch)}>Select safe updates</Button>
        <Button variant="ghost" size="sm" onClick={onClearSelection} disabled={selected === 0}>Clear selection</Button>
      </div>
      {visible.length === 0 ? (
        <p className="import-muted">No shows match this filter.</p>
      ) : (
        <ul className="import-show-list">
          {visible.map((show) => {
            const assessment = assessments.get(show.import_id)!
            const status = rowStatus(assessment, matchStateFor(show), canMatch(show))
            const poster = posterFor(show)
            const match = matchFor(show)
            const first = assessment.issues.find((issue) => issue.level !== 'warning') ?? assessment.issues[0]
            return (
              <li key={show.import_id} className="import-show" data-status={status.key === 'suggested' || status.key === 'existing' ? 'existing' : assessment.status}>
                <CheckboxField
                  className="import-show-check"
                  label={<span className="sr-only">Import {show.title || show.import_id}</span>}
                  checked={show.selected}
                  disabled={(assessment.status === 'blocked' || status.key === 'unchanged') && !show.selected}
                  onChange={(event) => onToggle(show.import_id, event.target.checked)}
                />
                <div className="import-show-poster" aria-hidden="true">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL from the package; nothing to optimize */}
                  {poster?.url ? <img src={poster.url} alt="" loading="lazy" /> : <ImageOff />}
                </div>
                <div className="import-show-text">
                  <span className="import-show-title">{show.title || 'Untitled show'}</span>
                  <span className="import-muted">{formatImportDate(show.date)} · {formatImportTime(show.time)} · {venueFor(show)}</span>
                  {match && <span className="import-muted">{match}</span>}
                  <span className="import-show-badges">
                    <Badge variant={status.tone}>{status.label}</Badge>
                    {assessment.unreviewedDuplicates > 0 && <Badge variant="warning">Possible duplicate</Badge>}
                    {!poster && <Badge variant="outline">No poster</Badge>}
                    {show.edited && <Badge variant="info">Edited</Badge>}
                    <span className="import-show-id">{show.import_id}</span>
                  </span>
                  {first && <span className={first.level === 'warning' ? 'import-muted' : 'import-show-issue'}>{first.message}{assessment.issues.length > 1 ? ` (+${assessment.issues.length - 1} more)` : ''}</span>}
                </div>
                <div className="import-show-edit import-actions">
                  {canMatch(show) && <Button variant="outline" size="sm" onClick={(event) => onMatch(show.import_id, event.currentTarget)}
                    aria-label={`Match existing show for ${show.title || show.import_id}`}>Match existing</Button>}
                  <Button variant="outline" size="sm" onClick={(event) => onEdit(show.import_id, event.currentTarget)}
                    aria-label={`Review package details for ${show.title || show.import_id}`}>Review package details</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
