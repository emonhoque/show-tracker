'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { MenuSelect, type MenuSelectGroup } from '@/components/ui/select'
import { SeriesDialog } from '@/components/SeriesDialog'
import { formatDateSpan, isSeriesArchived } from '@/lib/series'
import type { SeriesRef } from '@/lib/types'

const NONE = ''
const CREATE = '__create__'

interface SeriesOption extends SeriesRef {
  show_count: number
  first_date: string | null
  last_date: string | null
  /** Every date has started (`isSeriesArchived`), evaluated when the list loads. */
  archived: boolean
}

/**
 * The optional Series field on Add Show and Edit Show: None, an existing series, or "Create new series…" (a
 * stacked dialog). Series are member-managed and empty ones stay selectable ("no dates yet") so a series created
 * and then abandoned is never lost.
 *
 * Archived series (every date has started, derived from the dates) are left out of the list until the member asks
 * for them with the small "Show archived series" link; the show's own series and the current selection always stay
 * listed, so editing a historical show never loses or hides its series.
 */
export function SeriesField({ value, onChange, onCreated, disabled, current }: {
  value: string
  onChange: (seriesId: string) => void
  /** Called with a series this field just created, so the form can say so if its own save fails. */
  onCreated?: (series: SeriesRef) => void
  disabled?: boolean
  /** The show's present series, kept selectable even if the list could not be loaded. */
  current?: SeriesRef | null
}) {
  const [options, setOptions] = useState<SeriesOption[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/series', { headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok) throw new Error('load failed')
      const now = new Date()
      const loaded = ((await response.json()).series ?? []) as Omit<SeriesOption, 'archived'>[]
      setOptions(loaded.map((series) => ({ ...series, archived: isSeriesArchived(series, now) })))
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])
  useEffect(() => {
    queueMicrotask(() => void load())
  }, [load])

  const label = (series: SeriesOption) => series.show_count === 0
    ? `${series.name} (no dates yet)`
    : `${series.name} (${series.show_count} date${series.show_count === 1 ? '' : 's'}, ${formatDateSpan(series.first_date!, series.last_date!)})`
  const pinned = (series: SeriesOption) => series.id === value || series.id === current?.id
  const active = options.filter((series) => !series.archived)
  const archived = options.filter((series) => series.archived)
  const archivedListed = archived.filter((series) => showArchived || pinned(series))
  const archivedHidden = archived.length - archivedListed.length
  const currentUnlisted = current && !options.some((series) => series.id === current.id)
  const toOption = (series: SeriesOption) => ({ value: series.id, label: label(series) })
  const groups: MenuSelectGroup[] = [
    { options: [{ value: NONE, label: 'None' }] },
    ...(active.length > 0 || currentUnlisted ? [{ label: 'Series', options: [
      ...active.map(toOption),
      ...(currentUnlisted ? [{ value: current.id, label: current.name }] : []),
    ] }] : []),
    ...(archivedListed.length > 0 ? [{ label: 'Archived', options: archivedListed.map(toOption) }] : []),
    { options: [{ value: CREATE, label: 'Create new series…' }] },
  ]

  return (
    <>
      <div className="grid gap-1.5">
        <Field label="Series" description={loadFailed
          ? 'Series could not be loaded. You can still save the show without one.'
          : 'Optional. Group related dates, such as a tour or a festival.'}>
          <MenuSelect value={value} groups={groups} disabled={disabled}
            onValueChange={(next) => (next === CREATE ? setCreating(true) : onChange(next))} />
        </Field>
        {(archivedHidden > 0 || showArchived) && archived.length > 0 && (
          <p className="text-xs text-muted-foreground">
            <Button type="button" variant="link" className="text-xs" disabled={disabled} onClick={() => setShowArchived((open) => !open)}>
              {showArchived ? 'Hide archived series' : `Show archived series (${archivedHidden})`}
            </Button>
          </p>
        )}
      </div>
      <SeriesDialog open={creating} onOpenChange={setCreating}
        onSaved={(series) => {
          setOptions((current) => [...current, { ...series, show_count: 0, first_date: null, last_date: null, archived: false }]
            .sort((a, b) => a.name.localeCompare(b.name)))
          onCreated?.(series)
          onChange(series.id)
        }} />
    </>
  )
}
