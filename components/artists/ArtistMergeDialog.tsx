'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { ArrowLeftRight } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { countLabel } from '@/lib/admin-directories'
import {
  MERGE_PROFILE_LABELS, mergeDroppedLabel, mergeMovements, type ArtistMergePlan, type ArtistMergeSide, type MergeProfileField,
} from '@/lib/artist-merge'
import { failureText } from '@/lib/failure-text'
import { showPath } from '@/lib/show-share'
import { formatBostonDate } from '@/lib/time'

// FT-0138: manual artist consolidation. The administrator picks which artist stays, reads what moves, chooses explicitly where
// two different profiles collide, and types MERGE. The preview carries a digest; if anything it counted changed, the database
// refuses and this dialog reads the preview again. Nothing here is automatic: the "same name" shortcuts only fill the search.

/** The shows named in the refusal; the rest are counted. */
const SHARED_SHOWN = 5
const CONFIRMATION = 'MERGE'

interface Candidate { id: string; name: string; disambiguation: string | null }

export function ArtistMergeDialog({ artist, suggestions, proposed = null, onClose, onMerged }: {
  /** The artist the administrator started from. */
  artist: Candidate
  /** Other artists that look like the same act (same name); a shortcut only. */
  suggestions: Candidate[]
  /** The other artist, when a correction names it. */
  proposed?: Candidate | null
  onClose: () => void
  onMerged: (kept: string, summary: string) => void
}) {
  const [other, setOther] = useState<Candidate | null>(proposed)
  // The started-from artist is removed by default; either can stay.
  const [keepStarted, setKeepStarted] = useState(false)
  const [plan, setPlan] = useState<ArtistMergePlan | null>(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [resolution, setResolution] = useState<Partial<Record<MergeProfileField, 'source' | 'target'>>>({})
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const sourceId = other ? (keepStarted ? other.id : artist.id) : null
  const targetId = other ? (keepStarted ? artist.id : other.id) : null

  useEffect(() => {
    if (!sourceId || !targetId) return
    const controller = new AbortController()
    fetch(`/api/artists/merge?${new URLSearchParams({ source_id: sourceId, target_id: targetId })}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok || data.status !== 'ready') throw new Error(data.error || 'The artists could not be read.')
        setPlan(data as ArtistMergePlan)
        setLoadError('')
      })
      .catch((caught) => { if (!controller.signal.aborted) setLoadError(failureText(caught, 'The artists could not be read.')) })
    return () => controller.abort()
  }, [sourceId, targetId, attempt])

  const search = useCallback(async (text: string, signal: AbortSignal) => {
    const response = await fetch(`/api/artists/identities?q=${encodeURIComponent(text)}`, { signal })
    const data = await response.json()
    if (!response.ok) throw new Error('search')
    return ((data.artists ?? []) as Array<{ id: string; artist_name: string; disambiguation: string | null; lineup_count?: number }>)
      .filter((candidate) => candidate.id !== artist.id)
      .map((candidate) => ({ id: candidate.id, label: candidate.artist_name, detail: [candidate.disambiguation, typeof candidate.lineup_count === 'number' ? countLabel(candidate.lineup_count, 'show') : null].filter(Boolean).join(' · ') || undefined }))
  }, [artist.id])

  const choose = (candidate: Candidate) => { setOther(candidate); setPlan(null); setLoadError(''); setResolution({}); setTyped(''); setError('') }
  const reset = () => { setOther(null); setPlan(null); setLoadError(''); setResolution({}); setTyped(''); setError('') }
  const swap = () => { setKeepStarted((value) => !value); setPlan(null); setResolution({}); setTyped(''); setError('') }

  const unresolved = plan ? plan.profile_conflicts.filter((conflict) => !resolution[conflict.field]) : []
  const blocked = plan ? plan.shared_shows.length > 0 : false
  const ready = Boolean(plan) && !blocked && unresolved.length === 0 && typed.trim().toUpperCase() === CONFIRMATION

  const submit = async () => {
    if (!plan || !ready) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/artists/merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_id: plan.source.id, target_id: plan.target.id, digest: plan.digest, resolution }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (data.status === 'stale') { setPlan(null); setTyped(''); setAttempt((value) => value + 1) }
        throw new Error(data.error || 'The artists could not be merged. Nothing was changed.')
      }
      onMerged(plan.target.name, `${countLabel(data.entries_moved ?? 0, 'lineup entry', 'lineup entries')} on ${countLabel(data.shows_affected ?? 0, 'show')} and ${countLabel(data.releases_moved ?? 0, 'release')} now belong to “${plan.target.name}”.`)
    } catch (caught) {
      setError(failureText(caught, 'The artists could not be merged. Nothing was changed.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Merge artists</DialogTitle>
          <DialogDescription>
            Combine two records of the same act. One artist stays; the other is removed and everything that used it moves to the one that stays. You choose both; nothing is merged automatically.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!other && (
            <>
              <p className="admin-card-lede">Merging <strong>{label(artist)}</strong>. Choose the other artist.</p>
              {suggestions.length > 0 && (
                <div className="admin-pair-actions">
                  {suggestions.slice(0, 3).map((candidate) => (
                    <Button key={candidate.id} type="button" variant="outline" onClick={() => choose(candidate)}>Same name: {label(candidate)}</Button>
                  ))}
                </div>
              )}
              <EntitySearchFilter label="Search for the other artist" placeholder="Artist name" search={search}
                onChoose={(option: EntityOption) => choose({ id: option.id, name: option.label, disambiguation: option.detail ?? null })} />
            </>
          )}
          {other && !plan && !loadError && <AdminRecordsLoading label="Reading both artists" />}
          {other && loadError && (
            <Alert tone="danger">
              {loadError} <Button variant="ghost" onClick={() => setAttempt((value) => value + 1)}>Try again</Button> <Button variant="ghost" onClick={reset}>Choose another artist</Button>
            </Alert>
          )}
          {plan && (
            <>
              <div className="admin-pair-actions">
                <span className="admin-card-lede">Stays: <strong>{label(plan.target)}</strong> · Removed: <strong>{label(plan.source)}</strong></span>
                <Button variant="outline" disabled={busy} onClick={swap}><ArrowLeftRight aria-hidden="true" />Swap which stays</Button>
                <Button variant="ghost" disabled={busy} onClick={reset}>Choose another</Button>
              </div>

              {blocked && (
                <Alert tone="danger">
                  {countLabel(plan.shared_shows.length, 'show')} list{plan.shared_shows.length === 1 ? 's' : ''} both artists, so merging would bill one act twice. Edit the lineup of each first:
                  <ul className="admin-merge-summary">
                    {plan.shared_shows.slice(0, SHARED_SHOWN).map((show) => (
                      <li key={show.id}>{show.recycled ? show.title : <Link href={showPath({ id: show.id, slug: show.slug })} className="underline">{show.title}</Link>} ({formatBostonDate(show.date_time)}{show.recycled ? ', in the recycling bin: restore or permanently delete it first' : ''})</li>
                    ))}
                    {plan.shared_shows.length > SHARED_SHOWN && <li>and {countLabel(plan.shared_shows.length - SHARED_SHOWN, 'more show')}</li>}
                  </ul>
                </Alert>
              )}

              <p className="admin-section-title">What moves to {plan.target.name}</p>
              {mergeMovements(plan.source.counts).length > 0
                ? <ul className="admin-merge-summary">{mergeMovements(plan.source.counts).map((line) => <li key={line}>{line}</li>)}</ul>
                : <p className="admin-card-lede">{plan.source.name} is not used anywhere yet.</p>}
              <ul className="admin-merge-summary">
                {plan.overlap.followers > 0 && <li>{countLabel(plan.overlap.followers, 'member')} follow both: each keeps one follow, with the earlier date.</li>}
                {plan.overlap.discord_follows > 0 && <li>{countLabel(plan.overlap.discord_follows, 'Discord channel')} follow both: one follow is kept, and no release is announced twice.</li>}
                {plan.source.counts.identity_decisions > 0 && <li>{countLabel(plan.source.counts.identity_decisions, 'Spotify identity decision')} about {plan.source.name} stay on record, but no longer link to an artist.</li>}
                <li>Every old page address of {plan.source.name} opens {plan.target.name}. Earned achievements are not changed.</li>
                <li>The audit log records the merge. It cannot be undone automatically.</li>
              </ul>

              {plan.profile_conflicts.map((conflict) => (
                <Field key={conflict.field} label={`${MERGE_PROFILE_LABELS[conflict.field]}: which does ${plan.target.name} keep?`} required>
                  <NativeSelect value={resolution[conflict.field] ?? ''} disabled={busy}
                    onChange={(event) => setResolution((current) => ({ ...current, [conflict.field]: (event.target.value || undefined) as 'source' | 'target' | undefined }))}>
                    <option value="">Choose one</option>
                    <option value="target">Keep {plan.target.name}’s: {conflict.target}</option>
                    <option value="source">Use {plan.source.name}’s: {conflict.source}</option>
                  </NativeSelect>
                </Field>
              ))}
              {Object.keys(plan.dropped).length > 0 && (
                <p className="admin-card-lede">Not carried over, and recorded in the audit log: {Object.entries(plan.dropped).map(([key, value]) => `${mergeDroppedLabel(key)} (${value})`).join(', ')}.</p>
              )}
              {plan.source.counts.secret_achievements > 0 && (
                <Alert tone="warning">A secret achievement is tied to {plan.source.name}’s Spotify profile. The merge is refused if that profile would be dropped.</Alert>
              )}
              <Field label={`Type ${CONFIRMATION} to confirm`}>
                <Input value={typed} autoComplete="off" disabled={busy || blocked} onChange={(event) => setTyped(event.target.value)} />
              </Field>
            </>
          )}
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={!ready} loading={busy} onClick={() => void submit()}>
            {busy ? 'Merging…' : 'Merge artists'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function label(value: Candidate | ArtistMergeSide): string {
  const name = 'name' in value ? value.name : ''
  return value.disambiguation ? `${name} (${value.disambiguation})` : name
}
