'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { MenuSelect, NativeSelect } from '@/components/ui/select'
import { SearchField } from '@/components/ui/search-field'
import {
  GOAL_MAX, GOAL_TARGET_MAX, GOAL_TEMPLATES, draftFromTemplate, periodProblem, yearPeriod,
  type GoalDraft, type GoalKind, type GoalView, type PeriodKind,
} from '@/lib/goals'

const KIND_LABELS: Record<GoalKind, string> = {
  shows: 'Shows attended',
  unique_artists: 'Unique artists seen',
  new_artists: 'New artists (first time seen)',
  new_venues: 'New venues (first visit)',
  cities: 'Cities',
  festivals: 'Festivals',
  bucket_list: 'Bucket list artists seen',
  artist: 'A specific artist',
}
const PERIOD_LABELS: Record<PeriodKind, string> = { year: 'A calendar year', lifetime: 'All time', custom: 'Custom dates' }
const SCRATCH = 'scratch'

interface Found { id: string; artist_name: string; disambiguation: string | null }

/**
 * The Create goal flow (FT-0201). It starts from nothing or from a template: choosing a template only fills the fields below, which
 * the member can change before confirming (the target, the period and, for an artist goal, the artist). Nothing is created until
 * "Add goal", and nothing is ever assigned automatically. The artist is found with the same search the bucket list uses.
 * The same form edits a goal (`goal`): it opens with that goal's values and saves them in place.
 */
export function GoalDialog({ open, onOpenChange, year, onCreated, goal }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The current Eastern calendar year, never a fixed one. */
  year: number
  onCreated: () => void
  /** The goal being edited; none creates a new one. */
  goal?: GoalView | null
}) {
  const editing = Boolean(goal)
  const [start, setStart] = useState(SCRATCH)
  const [draft, setDraft] = useState<GoalDraft>(() => draftFromTemplate(null, year))
  const [artist, setArtist] = useState<Found | null>(null)
  const [typed, setTyped] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setStart(SCRATCH)
      setDraft(goal ? { kind: goal.kind, target: String(goal.target), period_kind: goal.period_kind, period_start: goal.period_start ?? '', period_end: goal.period_end ?? '', artist_id: goal.artist_id } : draftFromTemplate(null, year))
      setArtist(goal?.artist_id ? { id: goal.artist_id, artist_name: goal.artist_name ?? 'Artist', disambiguation: null } : null)
      setTyped(''); setFound(null); setError(''); setSaving(false)
    })
  }, [open, year, goal])

  useEffect(() => {
    const term = typed.trim()
    if (!term || artist) { queueMicrotask(() => setFound(null)); return }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/bucket-list/artists?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (response.ok && Array.isArray(data?.artists)) setFound(data.artists)
      } catch { /* a newer search replaced this one */ }
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [typed, artist])

  const choose = (value: string) => {
    setStart(value)
    setArtist(null); setTyped(''); setError('')
    setDraft(draftFromTemplate(GOAL_TEMPLATES.find((template) => template.label === value) ?? null, year))
  }
  const change = (patch: Partial<GoalDraft>) => { setError(''); setDraft((current) => ({ ...current, ...patch })) }
  // An artist goal reads best as "see them once"; leaving it puts the usual starting target back unless the member changed it.
  const setKind = (kind: GoalKind) => {
    const target = kind === 'artist' && draft.kind !== 'artist' ? '1' : kind !== 'artist' && draft.kind === 'artist' && draft.target === '1' ? '10' : draft.target
    change({ kind, target })
    if (kind !== 'artist') { setArtist(null); setTyped('') }
  }
  const setPeriodKind = (period_kind: PeriodKind) => {
    const bounds = period_kind === 'year' ? yearPeriod(year) : { period_start: '', period_end: '' }
    change({ period_kind, period_start: bounds.period_start ?? '', period_end: bounds.period_end ?? '' })
  }
  const draftYear = draft.period_start.slice(0, 4)
  const years = useMemo(() => {
    const list = Array.from({ length: 8 }, (_, i) => year + 1 - i)
    const own = Number(draftYear)
    return own && !list.includes(own) ? [...list, own].sort((a, b) => b - a) : list
  }, [year, draftYear])

  const submit = async () => {
    const target = Number(draft.target)
    if (!Number.isInteger(target) || target < 1 || target > GOAL_TARGET_MAX) return setError(`Enter a target from 1 to ${GOAL_TARGET_MAX.toLocaleString('en-US')}.`)
    if (draft.kind === 'artist' && !artist) return setError('Choose an artist.')
    const period = { period_kind: draft.period_kind, period_start: draft.period_kind === 'lifetime' ? null : draft.period_start, period_end: draft.period_kind === 'lifetime' ? null : draft.period_end }
    const problem = periodProblem(period)
    if (problem) return setError(problem)
    setSaving(true)
    try {
      const response = await fetch(goal ? `/api/goals/${goal.id}` : '/api/goals', {
        method: goal ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: draft.kind, target, artist_id: draft.kind === 'artist' ? artist?.id : null, ...period }),
      })
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || (editing ? 'Could not save the goal.' : 'Could not add the goal.'))
      onOpenChange(false)
      onCreated()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : editing ? 'Could not save the goal.' : 'Could not add the goal.')
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit goal' : 'Add a goal'}</DialogTitle>
          <DialogDescription>{editing ? 'Change anything. Progress is recounted for the new target and period. Only you see your goals.' : 'Start from a suggestion or from scratch, then change anything. Only you see your goals.'}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form className="goal-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
            {!editing && <Field label="Start from">
              <MenuSelect value={start} onValueChange={choose} groups={[
                { options: [{ value: SCRATCH, label: 'From scratch' }] },
                { label: 'Suggestions', options: GOAL_TEMPLATES.map((template) => ({ value: template.label, label: template.label.replace(/this year/, `in ${year}`) })) },
              ]} />
            </Field>}
            <Field label="Goal">
              <MenuSelect value={draft.kind} onValueChange={(value) => setKind(value as GoalKind)}
                groups={[{ options: (Object.keys(KIND_LABELS) as GoalKind[]).map((kind) => ({ value: kind, label: KIND_LABELS[kind] })) }]} />
            </Field>
            {draft.kind === 'bucket_list' && (
              <p className="text-xs text-muted-foreground">Counts shows you attend after you add an artist to your bucket list. If you remove an artist and add them again, counting starts again from then.</p>
            )}
            {draft.kind === 'artist' && (
              <div className="goal-artist">
                {artist ? (
                  <p className="goal-artist-chosen">
                    <span>{artist.artist_name}{artist.disambiguation ? ` · ${artist.disambiguation}` : ''}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => { setArtist(null); setTyped('') }}>Change<span className="sr-only"> artist</span></Button>
                  </p>
                ) : (
                  <>
                    <SearchField label="Artist" value={typed} onValueChange={setTyped} placeholder="Search artists" />
                    {found && (
                      <ul className="goal-found" aria-label="Matching artists">
                        {found.length === 0 && <li className="goal-note">No artist by that name in Show Tracker yet.</li>}
                        {found.map((match) => (
                          <li key={match.id}>
                            <button type="button" onClick={() => { setArtist(match); setTyped(''); setFound(null) }}>
                              {match.artist_name}{match.disambiguation ? ` · ${match.disambiguation}` : ''}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}
            <Field label={draft.kind === 'artist' ? 'Times to see them' : 'Target'}>
              <Input type="number" inputMode="numeric" min={1} max={GOAL_TARGET_MAX} step={1} value={draft.target} onChange={(event) => change({ target: event.target.value })} />
            </Field>
            <Field label="Period">
              <MenuSelect value={draft.period_kind} onValueChange={(value) => setPeriodKind(value as PeriodKind)}
                groups={[{ options: (Object.keys(PERIOD_LABELS) as PeriodKind[]).map((kind) => ({ value: kind, label: PERIOD_LABELS[kind] })) }]} />
            </Field>
            {draft.period_kind === 'year' && (
              <Field label="Year">
                <NativeSelect value={draftYear} onChange={(event) => change({ period_start: yearPeriod(Number(event.target.value)).period_start!, period_end: yearPeriod(Number(event.target.value)).period_end! })}>
                  {years.map((value) => <option key={value} value={value}>{value}</option>)}
                </NativeSelect>
              </Field>
            )}
            {draft.period_kind === 'custom' && (
              <div className="goal-dates">
                <Field label="From"><Input type="date" value={draft.period_start} onChange={(event) => change({ period_start: event.target.value })} /></Field>
                <Field label="Until"><Input type="date" value={draft.period_end} onChange={(event) => change({ period_end: event.target.value })} /></Field>
              </div>
            )}
            {error && <FieldError>{error}</FieldError>}
            <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={saving} aria-busy={saving || undefined} onClick={() => void submit()}>{saving ? (editing ? 'Saving…' : 'Adding…') : editing ? 'Save goal' : 'Add goal'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { GOAL_MAX }
