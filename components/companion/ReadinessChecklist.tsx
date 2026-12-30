'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ListChecks, Plus, TicketCheck, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { fireConfetti } from '@/lib/confetti'
import { failureText } from '@/lib/failure-text'
import { READ_ONLY_MESSAGE } from '@/lib/offline/mode'
import {
  CHECKLIST_CUSTOM_MAX, CHECKLIST_LABEL_MAX, checklistLines, checklistProgress, type ChecklistBuiltin, type ChecklistRow,
} from '@/lib/companion/checklist-lines'
import { fetchNew } from '@/lib/create-once'

/*
 * The readiness checklist (FT-0173): personal, optional and never a gate. Ticks save at once; a failed save puts the tick
 * back and says so. The ticket line follows the member's ticket record and is changed there, not here.
 */

type Target = { show_id: string }

export function ReadinessChecklist({ target, rows, tickets, onChanged, headingId, readOnly = false }: {
  target: Target
  rows: readonly ChecklistRow[]
  /** The derived ticket line, or null when there is nothing to say. */
  tickets: { done: boolean; label: string } | null
  /** Called after a successful change with how to change the page's copy (applied to its latest rows, so quick ticks never undo each other). */
  onChanged: (update: (rows: ChecklistRow[]) => ChecklistRow[]) => void
  headingId: string
  /** Offline (FT-0275): the saved ticks are shown, never changed. */
  readOnly?: boolean
}) {
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState('')
  const lines = checklistLines(rows, tickets)
  const progress = checklistProgress(lines)
  const customCount = rows.filter((row) => row.builtin === null).length
  const panel = useRef<HTMLDivElement>(null)
  // The checklist is complete as the page last drew it. Read after a tick is saved, never during the first render: opening or
  // reloading an already complete checklist therefore never celebrates (FT-0322).
  const complete = useRef(false)
  useEffect(() => { complete.current = progress.total > 0 && progress.done === progress.total }, [progress.done, progress.total])
  const celebrateWhenComplete = async (saved: Promise<boolean>, ticked: boolean) => {
    if (await saved && ticked && complete.current) fireConfetti(panel.current)
  }

  /**
   * Sends one change. A tick (`revert` given) shows at once and is put back if the save fails; adding and removing wait for
   * the server, so a reminder never appears or disappears and then comes back.
   */
  const send = async (key: string, request: () => Promise<Response>, apply: (current: ChecklistRow[], body: unknown) => ChecklistRow[],
    revert?: (current: ChecklistRow[]) => ChecklistRow[]) => {
    if (readOnly) { setError(READ_ONLY_MESSAGE); return false }
    setBusy((current) => new Set(current).add(key))
    setError('')
    if (revert) onChanged((current) => apply([...current], null))
    try {
      const response = await request()
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the checklist.')
      if (!revert) onChanged((current) => apply([...current], body))
      return true
    } catch (caught) {
      if (revert) onChanged((current) => revert([...current]))
      setError(failureText(caught, 'Could not save the checklist.'))
      return false
    } finally {
      setBusy((current) => { const next = new Set(current); next.delete(key); return next })
    }
  }

  const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  const setBuiltin = (builtin: ChecklistBuiltin, done: boolean) => (current: ChecklistRow[]) => {
    const existing = current.find((row) => row.builtin === builtin)
    return existing
      ? current.map((row) => (row === existing ? { ...row, done } : row))
      : [...current, { id: `local-${builtin}`, builtin, label: null, done, created_at: new Date().toISOString() }]
  }
  const tickBuiltin = (builtin: ChecklistBuiltin, done: boolean) => celebrateWhenComplete(send(`builtin:${builtin}`,
    () => fetch('/api/companion/checklist', json('POST', { target, builtin, done })), setBuiltin(builtin, done), setBuiltin(builtin, !done)), done)

  const setCustom = (id: string, done: boolean) => (current: ChecklistRow[]) => current.map((row) => (row.id === id ? { ...row, done } : row))
  const tickCustom = (id: string, done: boolean) => celebrateWhenComplete(send(`custom:${id}`,
    () => fetch('/api/companion/checklist', json('PATCH', { id, done })), setCustom(id, done), setCustom(id, !done)), done)

  const remove = (id: string) => send(`custom:${id}`,
    () => fetch(`/api/companion/checklist?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
    (current) => current.filter((row) => row.id !== id))

  /** The row goes with its button: the keyboard moves to the next reminder's Remove, or to the field that adds one. */
  const removeAt = async (id: string) => {
    const buttons = [...(panel.current?.querySelectorAll<HTMLElement>('[data-remove]') ?? [])]
    const index = buttons.findIndex((button) => button.dataset.remove === id)
    const next = buttons[index + 1] ?? buttons[index - 1]
    const had = document.activeElement === buttons[index]
    if (await remove(id) && had) (next?.isConnected ? next : document.getElementById(inputId))?.focus({ preventScroll: true })
  }

  const add = async (event: React.FormEvent) => {
    event.preventDefault()
    const label = draft.trim()
    if (!label) return setError('Write the reminder first.')
    const saved = await send('add', () => fetchNew('/api/companion/checklist', json('POST', { target, label })),
      (current, body) => [...current, (body as { item: ChecklistRow }).item])
    if (saved) setDraft('')
  }

  return (
    <div ref={panel} className="grid gap-3">
      <div className="grid gap-1.5">
        <p className="text-sm text-muted-foreground" aria-live="polite">{progress.done} of {progress.total} ready</p>
        <ProgressBar value={progress.done} max={progress.total} decorative size="sm" />
      </div>
      <ul className="companion-checklist" aria-labelledby={headingId}>
        {lines.map((line) => (
          <li key={line.key}>
            {line.kind === 'tickets' ? (
              <p className="companion-checklist-derived" data-done={line.done || undefined}>
                <TicketCheck aria-hidden="true" className="size-4 shrink-0" />
                <span>{line.label}</span>
              </p>
            ) : (
              <div className="flex items-center gap-1">
                <CheckboxField className="min-w-0 flex-1" label={line.label} checked={line.done}
                  disabled={readOnly} aria-busy={busy.has(line.key) || undefined}
                  onChange={(event) => void (busy.has(line.key) ? undefined : line.kind === 'builtin' ? tickBuiltin(line.builtin, event.currentTarget.checked) : tickCustom(line.id, event.currentTarget.checked))} />
                {line.kind === 'custom' && !readOnly && (
                  <IconButton label={`Remove “${line.label}”`} data-remove={line.id} aria-disabled={busy.has(line.key) || undefined} onClick={() => { if (!busy.has(line.key)) void removeAt(line.id) }}>
                    <X aria-hidden="true" />
                  </IconButton>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {readOnly ? (
        <p className="text-sm text-muted-foreground">{READ_ONLY_MESSAGE}</p>
      ) : customCount < CHECKLIST_CUSTOM_MAX ? (
        <form className="flex gap-2" onSubmit={add}>
          <label htmlFor={inputId} className="sr-only">Add a reminder</label>
          <Input id={inputId} value={draft} maxLength={CHECKLIST_LABEL_MAX} placeholder="Add a reminder"
            onChange={(event) => setDraft(event.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" variant="outline" loading={busy.has('add')}><Plus aria-hidden="true" />Add</Button>
        </form>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><ListChecks aria-hidden="true" className="size-4" />You have the most reminders a checklist can hold.</p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  )
}
