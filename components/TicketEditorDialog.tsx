'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription } from '@/components/ui/form'
import { MenuSelect, type MenuSelectGroup } from '@/components/ui/select'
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

function TicketForm({ show, status, setStatus, where, setWhere, saving, setSaving, onSaved, onCancel, save: saveEdit }: {
  show: Pick<Show, 'id' | 'title' | 'ticket_provider'>
  status: StatusChoice
  setStatus: (status: StatusChoice) => void
  where: string
  setWhere: (where: string) => void
  saving: boolean
  setSaving: (saving: boolean) => void
  onSaved: (ticket: MyTicket) => void | Promise<void>
  onCancel: () => void
  save?: (edit: TicketEdit) => Promise<MyTicket>
}) {
  const [error, setError] = useState('')
  const official = getTicketProvider(show.ticket_provider)
  const whereGroups: MenuSelectGroup[] = [
    { options: [{ value: INHERIT, label: official ? `Show's provider (${official.name})` : 'Not specified' }] },
    { label: 'Another provider', options: TICKET_PROVIDERS.filter((entry) => entry.key !== official?.key).map((entry) => ({ value: provider(entry.key), label: entry.name })) },
    { label: 'Another way', options: ACCESS_METHODS.map((entry) => ({ value: method(entry.value), label: entry.label })) },
  ]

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
    <form onSubmit={save}>
      <DialogBody>
        <div className="grid gap-1.5">
          <span className="text-sm font-medium text-foreground">Ticket status</span>
          <SegmentedControl label="Ticket status" options={statusOptions} value={status} onValueChange={setStatus} className="w-full" />
          <FieldDescription>Secured covers purchased, complimentary and guest-list tickets alike. It does not change your RSVP or attendance.</FieldDescription>
        </div>

        <Field label="Where is your ticket?" description="Private to you. Choose a provider only if it differs from the show’s.">
          <MenuSelect value={where} onValueChange={setWhere} groups={whereGroups} />
        </Field>
      </DialogBody>

      <DialogFooter error={error}>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save'}</Button>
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
  const initialStatus: StatusChoice = ticket.status ?? 'unset'
  const initialWhere = toChoice(ticket)
  const [status, setStatus] = useState<StatusChoice>(initialStatus)
  const [where, setWhere] = useState(initialWhere)
  const [saving, setSaving] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [prevKey, setPrevKey] = useState(`${open}-${show.id}-${initialStatus}-${initialWhere}`)

  const currentKey = `${open}-${show.id}-${initialStatus}-${initialWhere}`
  if (currentKey !== prevKey) {
    setPrevKey(currentKey)
    if (open) {
      setStatus(initialStatus)
      setWhere(initialWhere)
      setSaving(false)
      setDiscardOpen(false)
    }
  }

  const isDirty = open && (status !== initialStatus || where !== initialWhere)
  const requestClose = () => {
    if (saving) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="form"
          busy={saving}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onCloseAutoFocus={(event) => {
            const target = restoreFocus?.()
            if (target) { event.preventDefault(); target.focus() }
          }}
        >
          <DialogHeader>
            <DialogTitle>Your ticket</DialogTitle>
            <DialogDescription>{show.title}. Only you can change this. Other members see only whether your ticket is secured.</DialogDescription>
          </DialogHeader>
          {open && (
            <TicketForm
              show={show}
              status={status}
              setStatus={setStatus}
              where={where}
              setWhere={setWhere}
              saving={saving}
              setSaving={setSaving}
              save={save}
              onCancel={requestClose}
              onSaved={async (saved) => { await onSaved(saved); setSaving(false); onOpenChange(false) }}
            />
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={isDirty} onOpenChange={setDiscardOpen} subject="ticket" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
