'use client'

// Adds or corrects a presale on a show page (FT-0314). The start is typed as a wall-clock time in an explicit time zone
// that the member picks; the server turns that pair into the instant, so the result never depends on the device zone.
// A shareable code is only for a code the whole group may see (it is posted to Discord), and needs a confirmation.

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PresaleFields, emptyPresaleDraft, presaleDraftError, savePresaleDraft, type PresaleDraft } from '@/components/PresaleFields'
import { failureText } from '@/lib/failure-text'
import { PRESALE_REMINDER_LEAD_MINUTES, presaleLocalValue, type ShowPresale } from '@/lib/presales'

interface PresaleDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  /** The presale being corrected; omit to add one. */
  presale?: ShowPresale | null
  onSaved: () => void
}

export function PresaleDialog(props: PresaleDialogProps) {
  // Remounts the form when it opens for a different presale, so no state is copied in an effect.
  return <PresaleForm key={`${props.open}-${props.presale?.id ?? 'new'}`} {...props} />
}

function PresaleForm({ open, onOpenChange, showId, presale, onSaved }: PresaleDialogProps) {
  const [initial] = useState<PresaleDraft>(() => presale ? {
    type: presale.presale_type, provider: presale.provider, timeZone: presale.time_zone,
    startsLocal: presaleLocalValue(presale.starts_at, presale.time_zone), link: presale.link ?? '',
    code: presale.shareable_code ?? '', shareable: Boolean(presale.shareable_code),
  } : emptyPresaleDraft())
  const [draft, setDraft] = useState(initial)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    const problem = presaleDraftError(draft)
    if (problem) return setError(problem)

    setSaving(true)
    try {
      await savePresaleDraft(showId, draft, presale ? { id: presale.id, opened: initial } : undefined)
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(failureText(caught, 'Something went wrong. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const requestClose = () => {
    if (saving) return
    if (JSON.stringify(draft) !== JSON.stringify(initial)) setDiscardOpen(true)
    else onOpenChange(false)
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose() }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{presale ? 'Edit presale' : 'Add a presale'}</DialogTitle>
          <DialogDescription>
            The group is reminded in Discord {PRESALE_REMINDER_LEAD_MINUTES} minutes before it starts. Members who are Going or Maybe and have no ticket are reminded in Show Tracker too. Changing the time moves both.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <DialogBody>
            <PresaleFields draft={draft} onChange={setDraft} required />
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>{saving ? 'Saving…' : presale ? 'Save presale' : 'Add presale'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} unsaved={open && JSON.stringify(draft) !== JSON.stringify(initial)} onOpenChange={setDiscardOpen} subject="presale" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
