'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'
import { ArtistFinder, type ArtistChoice } from '@/components/artists/ArtistFinder'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { MenuSelect, NativeSelect } from '@/components/ui/select'
import { IdentityThumb, SelectedIdentity } from '@/components/ui/identity-row'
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

/**
 * The Create goal flow (FT-0201). It starts from nothing or from a template: choosing a template only fills the fields below, which
 * the member can change before confirming (the target, the period and, for an artist goal, the artist). Nothing is created until
 * "Add goal", and nothing is ever assigned automatically. The artist is found with the shared finder: artists already in Show Tracker first,
 * then Spotify. An artist picked from Spotify is only a choice in this form; the server adds it when the goal is saved, never before.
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
  const [artist, setArtist] = useState<ArtistChoice | null>(null)
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { submit: sendWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()
  const changeRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setStart(SCRATCH)
      setDraft(goal ? { kind: goal.kind, target: String(goal.target), period_kind: goal.period_kind, period_start: goal.period_start ?? '', period_end: goal.period_end ?? '', artist_id: goal.artist_id } : draftFromTemplate(null, year))
      setArtist(goal?.artist_id ? { id: goal.artist_id, spotify_id: null, artist_name: goal.artist_name ?? 'Artist', disambiguation: null, image_url: null } : null)
      setTyped(''); setError(''); setSaving(false)
    })
  }, [open, year, goal])

  // The search and the chosen artist replace each other, so focus follows to the control that took its place.
  const pick = (choice: ArtistChoice | null) => {
    setArtist(choice); setTyped(''); setError('')
    requestAnimationFrame(() => (choice ? changeRef : searchRef).current?.focus())
  }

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
      const chosen = draft.kind !== 'artist' ? {} : artist?.id ? { artist_id: artist.id } : { spotify_artist_id: artist?.spotify_id }
      // The server asks first when an artist with this name and no Spotify profile exists; cancelling that saves nothing.
      const response = await sendWithChoice(goal ? `/api/goals/${goal.id}` : '/api/goals', { kind: draft.kind, target, ...chosen, ...period }, goal ? 'PATCH' : 'POST')
      if (!response) { setSaving(false); return }
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || (editing ? 'Could not save the goal.' : 'Could not add the goal.'))
      onOpenChange(false)
      onCreated()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : editing ? 'Could not save the goal.' : 'Could not add the goal.')
      setSaving(false)
    }
  }

  return (
    <>
    {choiceDialog}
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
                  <SelectedIdentity label="Artist" actionRef={changeRef} disabled={saving} onAction={() => pick(null)}
                    thumb={<IdentityThumb src={artist.image_url} />}
                    title={artist.artist_name}
                    meta={artist.id ? artist.disambiguation ?? undefined : 'From Spotify. Added to Show Tracker when you save the goal.'} />
                ) : (
                  <ArtistFinder ref={searchRef} label="Artist" value={typed} onValueChange={setTyped} action="Choose" spotify onPick={pick} />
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
    </>
  )
}

export { GOAL_MAX }
