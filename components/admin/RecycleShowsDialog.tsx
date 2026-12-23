'use client'

import { useEffect, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { countLabel } from '@/lib/admin-directories'
import { failureText } from '@/lib/failure-text'
import { RECYCLE_NOTE_MAX, dependencySummary, sumDependencies, type RecyclePreview } from '@/lib/show-recycling'

// FT-0310: moving one or many shows to the recycling bin. The administrator first reads what the shows hold (read from the
// database, not from the list), may record a reason, and confirms. The move is one transaction for all the shows; if any show
// changed since the preview nothing happens and the dialog asks for a new review. Nothing is destroyed: the bin restores.

const LISTED = 6

export function RecycleShowsDialog({ shows, onClose, onDone }: {
  shows: Array<{ id: string; title: string }>
  onClose: () => void
  onDone: (count: number) => void
}) {
  const [preview, setPreview] = useState<RecyclePreview | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/shows/recycling', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ action: 'preview', ids: shows.map((show) => show.id) }),
    })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.shows)) throw new Error('load')
        setPreview(data as RecyclePreview)
        setLoadFailed(false)
      })
      .catch(() => { if (!controller.signal.aborted) setLoadFailed(true) })
    return () => controller.abort()
  }, [shows, attempt])

  const unavailable = preview?.unavailable.length ?? 0
  const totals = preview ? sumDependencies(preview.shows) : null
  const kept = totals ? dependencySummary(totals) : []
  const upcoming = preview?.shows.filter((show) => show.upcoming).length ?? 0
  const count = preview?.shows.length ?? 0

  const submit = async () => {
    if (!preview || unavailable > 0) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/shows/recycling', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'recycle', ids: preview.shows.map((show) => show.id), ...(note.trim() ? { note: note.trim() } : {}) }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 409) { setPreview(null); setConfirmed(false); setAttempt((value) => value + 1) }
        throw new Error(data.error || 'The shows could not be moved. Nothing was changed.')
      }
      onDone(data.count ?? count)
    } catch (caught) {
      setError(failureText(caught, 'The shows could not be moved. Nothing was changed.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Move {countLabel(shows.length, 'show')} to the recycling bin</DialogTitle>
          <DialogDescription>
            The shows disappear for every member right away. Nothing is deleted: you can restore them from the recycling bin, or delete them for good there.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!preview && !loadFailed && <AdminRecordsLoading label="Reading what these shows hold" />}
          {loadFailed && (
            <Alert tone="danger">
              The shows could not be read. <Button variant="ghost" onClick={() => { setLoadFailed(false); setAttempt((value) => value + 1) }}>Try again</Button>
            </Alert>
          )}
          {preview && (
            <>
              {unavailable > 0 && (
                <Alert tone="warning">
                  {countLabel(unavailable, 'selected show')} no longer {unavailable === 1 ? 'is' : 'are'} available (already removed or in the bin). Close this dialog and review the list again.
                </Alert>
              )}
              <p className="admin-section-title">Shows</p>
              <ul className="admin-merge-summary">
                {preview.shows.slice(0, LISTED).map((show) => <li key={show.id}>{show.title}{show.upcoming ? ' (upcoming)' : ''}</li>)}
                {preview.shows.length > LISTED && <li>and {countLabel(preview.shows.length - LISTED, 'more show')}</li>}
              </ul>
              <p className="admin-section-title">What happens</p>
              <ul className="admin-merge-summary">
                <li>{kept.length > 0 ? `These stay with the shows and come back on restore: ${kept.join(', ')}.` : 'These shows hold no RSVPs, tickets or other records.'}</li>
                <li>Members no longer see them in lists, search, calendars, statistics, attendance, notifications or Recap. No badge is taken away or awarded for the move.</li>
                {upcoming > 0 && <li>{countLabel(upcoming, 'upcoming show')} will be hidden from members who planned to go.</li>}
                <li>The audit log records each show.</li>
              </ul>
              <Field label="Reason (optional)" description={`Kept with each show in the bin. ${RECYCLE_NOTE_MAX} characters or fewer.`}>
                <Textarea value={note} maxLength={RECYCLE_NOTE_MAX} rows={2} disabled={busy} onChange={(event) => setNote(event.target.value)} />
              </Field>
              <CheckboxField checked={confirmed} disabled={busy || unavailable > 0} onChange={(event) => setConfirmed(event.target.checked)}
                label={`Move ${countLabel(count, 'show')} to the recycling bin`} description="I have read what these shows hold." />
            </>
          )}
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={!preview || unavailable > 0 || count === 0 || !confirmed} loading={busy} onClick={() => void submit()}>
            {busy ? 'Moving…' : 'Move to recycling bin'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
