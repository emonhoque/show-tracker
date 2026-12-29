'use client'

import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { MoveQuestion } from '@/lib/group-membership'
import './group-management.css'

/**
 * Asked before a show leaves a group (FT-0162), wherever that is done: every show that would move with the group it is in now, what stays
 * as it is, and what stays behind with a festival. Cancel has the first focus and changes nothing, also for the shows that have no group.
 */
export function MoveShowsDialog({ question: { moving, to, notes }, others = 0, saves = false, busy, error, onCancel, onConfirm }: {
  question: MoveQuestion
  /** How many shows are added beside these, without leaving a group. */
  others?: number
  /** Part of a form: confirming saves everything else in it too. */
  saves?: boolean
  busy: boolean
  error?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const one = moving.length === 1
  const act = to ? 'Move' : 'Remove'
  const label = saves ? `${act} and save` : others > 0 ? `${act} ${moving.length} and add ${others}` : `${act} ${one ? 'show' : `${moving.length} shows`}`
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel() }}>
      <DialogContent size="confirm" busy={busy} onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus() }}>
        <DialogHeader>
          <DialogTitle>{to ? <>Move {one ? 'this show' : `${moving.length} shows`} to “{to.name}”?</> : <>Remove this show from “{moving[0].group.name}”?</>}</DialogTitle>
          <DialogDescription>
            {!to ? 'It will not be in any group.' : one ? 'It is in another group and leaves it.' : 'They are in other groups and leave them.'} Attendance, tickets, expenses, reviews, Journal cards and everything else on {one ? 'the show' : 'each show'} stay as they are. Earned badges stay, with their dates.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="group-removal-list" data-stacked="" aria-label="Shows that move">
            {moving.map((show) => <li key={show.id} className="group-removal-result"><span>{show.title}</span><span>From {show.group.name}</span></li>)}
          </ul>
          {notes.length > 0 && <ul className="group-move-notes" aria-label="What does not go with it">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" ref={cancelRef} onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="button" loading={busy} onClick={onConfirm}>{busy ? (saves ? 'Saving…' : 'Moving…') : label}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
