'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { TICKET_PROVIDERS, getTicketProvider } from '@/lib/ticket-providers'
import { ACCESS_METHODS, type AccessMethod, type MyTicket } from '@/lib/tickets'
import type { Show } from '@/lib/types'

type StatusChoice = 'unset' | 'not_yet' | 'secured'
const statusOptions = [
  { value: 'unset', label: 'Not set' },
  { value: 'not_yet', label: 'Not yet' },
  { value: 'secured', label: 'Secured' },
] as const

/** One select value for "where is your ticket": inherit the show's provider, a provider, or another way. */
const INHERIT = 'inherit'
const provider = (key: string) => `provider:${key}`
const method = (value: AccessMethod) => `method:${value}`

function toChoice(ticket: MyTicket) {
  if (ticket.providerOverride && getTicketProvider(ticket.providerOverride)) return provider(ticket.providerOverride)
  if (ticket.accessMethod) return method(ticket.accessMethod)
  return INHERIT
}

export interface TicketEdit { status: 'secured' | 'not_yet' | null; providerOverride: string | null; accessMethod: AccessMethod | null }

function TicketForm({ show, ticket, onSaved, onCancel, save: saveEdit }: {
  show: Pick<Show, 'id' | 'title' | 'ticket_provider'>
  ticket: MyTicket
  onSaved: (ticket: MyTicket) => void | Promise<void>
  onCancel: () => void
  save?: (edit: TicketEdit) => Promise<MyTicket>
}) {
  const [status, setStatus] = useState<StatusChoice>(ticket.status ?? 'unset')
  const [where, setWhere] = useState(() => toChoice(ticket))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const official = getTicketProvider(show.ticket_provider)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    const providerOverride = where.startsWith('provider:') ? where.slice('provider:'.length) : null
    const accessMethod = where.startsWith('method:') ? (where.slice('method:'.length) as AccessMethod) : null
    try {
      const edit: TicketEdit = { status: status === 'unset' ? null : status, providerOverride, accessMethod }
      if (saveEdit) {
        await onSaved(await saveEdit(edit))
      } else {
        const response = await fetch(`/api/shows/${show.id}/ticket`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(edit),
        })
        if (!response.ok) throw new Error('save failed')
        const data = await response.json() as { ticket: MyTicket }
        await onSaved(data.ticket)
      }
    } catch {
      // The choices stay as entered so the member can retry.
      setError('Your ticket details were not saved. Try again.')
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Your ticket</DialogTitle>
        <DialogDescription>{show.title}. Only you can change this. Other members see only whether your ticket is secured.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <span className="text-sm font-medium text-foreground">Ticket status</span>
        <SegmentedControl label="Ticket status" options={statusOptions} value={status} onValueChange={setStatus} className="w-full" />
        <FieldDescription>Secured covers purchased, complimentary and guest-list tickets alike. It does not change your RSVP or attendance.</FieldDescription>
      </div>

      <Field label="Where is your ticket?" description="Private to you. Choose a provider only if it differs from the show’s.">
        <NativeSelect value={where} onChange={(event) => setWhere(event.target.value)}>
          <option value={INHERIT}>{official ? `Show's provider (${official.name})` : 'Not specified'}</option>
          <optgroup label="Another provider">
            {TICKET_PROVIDERS.filter((entry) => entry.key !== official?.key).map((entry) => (
              <option key={entry.key} value={provider(entry.key)}>{entry.name}</option>
            ))}
          </optgroup>
          <optgroup label="Another way">
            {ACCESS_METHODS.map((entry) => <option key={entry.value} value={method(entry.value)}>{entry.label}</option>)}
          </optgroup>
        </NativeSelect>
      </Field>

      {error && <FieldError>{error}</FieldError>}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" loading={saving}>Save</Button>
      </DialogFooter>
    </form>
  )
}

/**
 * Manual ticket editor (Phase 4A, P4A-06 to P4A-08): status (including clearing it), a private provider
 * override or non-provider access method, and a way back to the show's provider. Opened from the show actions
 * menu or the personal status line. Saving never touches the RSVP, attendance or expenses, and never reopens the
 * one-time question. The form is mounted only while the dialog is open, so every opening starts from the stored
 * record.
 */
export function TicketEditorDialog({ open, onOpenChange, show, ticket, onSaved, save, restoreFocus }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  show: Pick<Show, 'id' | 'title' | 'ticket_provider'>
  ticket: MyTicket
  onSaved: (ticket: MyTicket) => void | Promise<void>
  /** Replaces the network save (the dev UI Kit has no API). The application never passes it. */
  save?: (edit: TicketEdit) => Promise<MyTicket>
  /** Where focus goes on close when the opener no longer exists (a closed menu item). */
  restoreFocus?: () => HTMLElement | null
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" onCloseAutoFocus={(event) => {
        const target = restoreFocus?.()
        if (target) { event.preventDefault(); target.focus() }
      }}>
        <TicketForm show={show} ticket={ticket} save={save} onCancel={() => onOpenChange(false)}
          onSaved={async (saved) => { await onSaved(saved); onOpenChange(false) }} />
      </DialogContent>
    </Dialog>
  )
}
