'use client'

import { useCallback, useEffect, useState } from 'react'
import { Field } from '@/components/ui/form'
import { MenuSelect, type MenuSelectGroup } from '@/components/ui/select'
import { SeriesDialog } from '@/components/SeriesDialog'
import { formatDateSpan } from '@/lib/series'
import type { SeriesRef } from '@/lib/types'

const NONE = ''
const CREATE = '__create__'

interface SeriesOption extends SeriesRef {
  show_count: number
  first_date: string | null
  last_date: string | null
}

/**
 * The optional Series field on Add Show and Edit Show: None, an existing series, or "Create new series…" (a
 * stacked dialog). Series are member-managed and empty ones stay selectable ("no dates yet") so a series created
 * and then abandoned is never lost.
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

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/series', { headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok) throw new Error('load failed')
      setOptions((await response.json()).series ?? [])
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
  const groups: MenuSelectGroup[] = [
    { options: [{ value: NONE, label: 'None' }] },
    ...(options.length > 0 || current ? [{ label: 'Series', options: [
      ...options.map((series) => ({ value: series.id, label: label(series) })),
      ...(current && !options.some((series) => series.id === current.id) ? [{ value: current.id, label: current.name }] : []),
    ] }] : []),
    { options: [{ value: CREATE, label: 'Create new series…' }] },
  ]

  return (
    <>
      <Field label="Series" description={loadFailed
        ? 'Series could not be loaded. You can still save the show without one.'
        : 'Optional. Group related dates, such as a tour or a festival.'}>
        <MenuSelect value={value} groups={groups} disabled={disabled}
          onValueChange={(next) => (next === CREATE ? setCreating(true) : onChange(next))} />
      </Field>
      <SeriesDialog open={creating} onOpenChange={setCreating}
        onSaved={(series) => {
          setOptions((current) => [...current, { ...series, show_count: 0, first_date: null, last_date: null }]
            .sort((a, b) => a.name.localeCompare(b.name)))
          onCreated?.(series)
          onChange(series.id)
        }} />
    </>
  )
}
