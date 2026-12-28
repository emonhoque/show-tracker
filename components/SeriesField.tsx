'use client'

import { useCallback, useEffect, useState } from 'react'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { MenuSelect, type MenuSelectGroup } from '@/components/ui/select'
import { SeriesDialog } from '@/components/SeriesDialog'
import { formatDateSpan, isSeriesArchived } from '@/lib/series'
import type { SeriesRef } from '@/lib/types'

const NONE = ''
const CREATE = '__create__'
const SERIES_SECTIONS = [
  { type: 'tour', label: 'Tours' },
  { type: 'festival', label: 'Festivals' },
  { type: 'other', label: 'Other groups' },
  { type: null, label: 'Groups' },
] as const

interface SeriesOption extends SeriesRef {
  show_count: number
  first_date: string | null
  last_date: string | null
  /** The zones of those two dates' venues. */
  first_zone?: string | null
  last_zone?: string | null
  /** Every date has started (`isSeriesArchived`), evaluated when the list loads. */
  archived: boolean
}

/**
 * The optional Tour or festival field on Add Show and Edit Show: None, an existing group, or Create group (a
 * stacked dialog). Series are member-managed and empty ones stay selectable ("no dates yet") so a series created
 * and then abandoned is never lost.
 *
 * Archived series (every date has started, derived from the dates) sit in a closed Archived groups section at the
 * end of the list; the show's own series and the current selection stay listed while it is closed, so editing a
 * historical show never loses or hides its series.
 */
export function SeriesField({ locked, ...props }: Choice & {
  /** Edit Show for a member: only administrators change the group of a show that exists, so it is said and not chosen. */
  locked?: boolean
}) {
  if (!locked) return <SeriesChoice {...props} />
  return (
    <Field label="Tour or festival" description="Only administrators can change this once the show exists.">
      <Input readOnly value={props.current?.name ?? 'None'} />
    </Field>
  )
}

interface Choice {
  value: string
  /** The group itself comes with its id where the list holds it. */
  onChange: (seriesId: string, series?: SeriesRef) => void
  /** Called with a series this field just created, so the form can say so if its own save fails. */
  onCreated?: (series: SeriesRef) => void
  disabled?: boolean
  /** The show's present series, kept selectable even if the list could not be loaded. */
  current?: SeriesRef | null
}

function SeriesChoice({ value, onChange, onCreated, disabled, current }: Choice) {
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
    ? `${series.name} (no shows yet)`
    : `${series.name} (${formatDateSpan({ date_time: series.first_date!, venue_time_zone: series.first_zone }, { date_time: series.last_date!, venue_time_zone: series.last_zone })})`
  const pinned = (series: SeriesOption) => series.id === value || series.id === current?.id
  const active = options.filter((series) => !series.archived)
  const archived = options.filter((series) => series.archived)
  const archivedListed = archived.filter((series) => showArchived || pinned(series))
  const archivedHidden = archived.length - archivedListed.length
  const currentUnlisted = current && !options.some((series) => series.id === current.id)
  const toOption = (series: SeriesOption) => ({ value: series.id, label: label(series) })
  const activeGroups = SERIES_SECTIONS.flatMap(({ type, label }) => {
    const entries = active.filter((series) => (series.type ?? null) === type).map(toOption)
    if (currentUnlisted && (current.type ?? null) === type) entries.push({ value: current.id, label: current.name })
    return entries.length ? [{ label, options: entries }] : []
  })
  const groups: MenuSelectGroup[] = [
    { options: [{ value: NONE, label: 'None' }] },
    ...activeGroups,
    ...(archived.length > 0 ? [{
      label: 'Archived',
      options: archivedListed.map(toOption),
      // Nothing to open or close when every archived series is already listed because it is in use.
      toggle: archivedHidden > 0 || showArchived
        ? { label: `Archived groups (${archived.length})`, open: showArchived, onToggle: () => setShowArchived((open) => !open) }
        : undefined,
    }] : []),
    { options: [{ value: CREATE, label: 'Create group…' }] },
  ]

  return (
    <>
      <Field label="Tour or festival" description={loadFailed ? 'Groups could not be loaded. You can still save the show.' : undefined}>
        <MenuSelect value={value} groups={groups} disabled={disabled}
          onValueChange={(next) => (next === CREATE ? setCreating(true) : onChange(next, options.find((series) => series.id === next)))} />
      </Field>
      <SeriesDialog open={creating} onOpenChange={setCreating}
        onSaved={(series) => {
          setOptions((current) => [...current, { ...series, show_count: 0, first_date: null, last_date: null, archived: false }]
            .sort((a, b) => a.name.localeCompare(b.name)))
          onCreated?.(series)
          onChange(series.id, series)
        }} />
    </>
  )
}
