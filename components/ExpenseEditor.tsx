'use client'

// MAINT-19A: a member's own expenses for one show, edited as one session. Adding, editing and removing expenses only
// changes the drafts on screen; one Save changes sends them together (PUT /api/shows/[id]/costs), and the database
// applies everything or nothing (MIG-047). Cancel discards the session. Used by the show page and My Shows.
// Amounts stay behind FinancialPrivacy: saved amounts need Reveal to edit, as before.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { ConcealableField, PrivateValue, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { useToast } from '@/components/ui/toast'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { COST_CATEGORIES, formatMinorUnits, getCategoryLabel, type CostCategory, type CostRecord } from '@/lib/costs'
import {
  buildChanges, changeCounts, changeSummary, draftError, draftState, draftTotal, draftsFrom, hasChanges, newDraft,
  type ExpenseDraft,
} from '@/lib/expense-editor'
import './expense-editor.css'

export function ExpenseList<T extends CostRecord>({ showId, costs, onChange, endpoint = `/api/shows/${showId}/costs`, subject = 'show' }: {
  /** The show the expenses belong to; ignored when `endpoint` is given. */
  showId?: string
  costs: T[]
  /** The saved list after a save or a reload. */
  onChange: (costs: T[]) => void
  /** Where the list is read and saved: a show's expenses by default, or a festival's (/api/series/[id]/costs, FT-0097). */
  endpoint?: string
  /** What the expenses are for in wording: "show" or "festival". */
  subject?: 'show' | 'festival'
}) {
  const { showToast } = useToast()
  const [drafts, setDrafts] = useState<ExpenseDraft[] | null>(null)
  const [loaded, setLoaded] = useState<CostRecord[]>([])
  const [showErrors, setShowErrors] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ message: string; stale?: boolean } | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const busy = useRef(false)
  const focusTarget = useRef<string | null>(null)
  // Focus targets by row and field. A stable Map in state rather than a ref: the callback refs below are created
  // during render, and only called by React after it.
  const [fields] = useState(() => new Map<string, HTMLElement>())
  const addButton = useRef<HTMLButtonElement>(null)
  const editing = drafts !== null
  const dirty = editing && hasChanges(drafts)

  const register = (id: string) => (element: HTMLElement | null) => {
    if (element) fields.set(id, element)
    else fields.delete(id)
  }

  // Focus moves after the drafts render: a new row's amount, or the row a member chose.
  useEffect(() => {
    const target = focusTarget.current
    if (!target) return
    focusTarget.current = null
    const element = fields.get(target) ?? fields.get(target.replace(/:amount$/, ':category'))
    element?.focus()
  }, [drafts, fields])

  // Leaving with typed expenses asks first, like Cancel: a link, signing out, or closing the page.
  const guard = useUnsavedGuard(dirty)

  const start = (mode: 'add' | 'edit') => {
    const next = draftsFrom(costs)
    const added = mode === 'add' ? newDraft() : null
    setLoaded(costs)
    setDrafts(added ? [...next, added] : next)
    setShowErrors(false)
    setError(null)
    focusTarget.current = `${(added ?? next[0])?.key}:amount`
  }

  const finish = () => {
    setDrafts(null)
    setDiscardOpen(false)
    setError(null)
    requestAnimationFrame(() => addButton.current?.focus())
  }

  const update = (key: string, change: Partial<ExpenseDraft>) =>
    setDrafts((current) => current && current.map((draft) => (draft.key === key ? { ...draft, ...change } : draft)))

  const addAnother = useCallback(() => {
    const added = newDraft()
    focusTarget.current = `${added.key}:amount`
    setDrafts((current) => [...(current ?? []), added])
  }, [])

  const remove = (draft: ExpenseDraft, index: number) => {
    if (draft.original) update(draft.key, { removed: true })
    else setDrafts((current) => current && current.filter((item) => item.key !== draft.key))
    // Keep the keyboard in the list: the next row, else the previous one, else Add another.
    const rest = (drafts ?? []).filter((item, i) => i !== index && !item.removed)
    const neighbour = rest[Math.min(index, rest.length - 1)]
    if (neighbour) focusTarget.current = `${neighbour.key}:amount`
    else requestAnimationFrame(() => fields.get('add-another')?.focus())
  }

  const reload = async () => {
    try {
      const response = await fetch(endpoint, { headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok) throw new Error()
      const fresh = await response.json()
      onChange(Array.isArray(fresh) ? fresh : [])
      finish()
      showToast({ title: 'Expenses reloaded', description: 'Your unsaved changes were discarded.', type: 'info' })
    } catch {
      setError({ message: 'Could not reload your expenses. Check your connection and try again.', stale: true })
    }
  }

  const save = async () => {
    if (!drafts || busy.current) return
    const built = buildChanges(loaded, drafts)
    if (!built.ok) {
      setShowErrors(true)
      setError({ message: built.invalid.length === 1 ? 'One amount needs fixing before you can save.' : `${built.invalid.length} amounts need fixing before you can save.` })
      focusTarget.current = `${built.invalid[0]}:amount`
      setDrafts([...drafts])
      return
    }
    const { inserts, updates, deletes } = built.changes
    if (inserts.length + updates.length + deletes.length === 0) {
      finish()
      return
    }
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(built.changes),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setError({ message: data?.error || 'Could not save your expenses. Try again.', stale: data?.stale === true })
        return
      }
      const counts = changeCounts(drafts)
      onChange(Array.isArray(data) ? data : [])
      finish()
      showToast({
        title: 'Expenses saved',
        description: [counts.added && `${counts.added} added`, counts.edited && `${counts.edited} updated`, counts.removed && `${counts.removed} removed`]
          .filter(Boolean).join(', '),
        type: 'success',
      })
    } catch {
      setError({ message: 'Could not save your expenses. Check your connection and try again.' })
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const requestCancel = () => {
    if (saving) return
    if (dirty) setDiscardOpen(true)
    else finish()
  }

  if (!editing) {
    return (
      <div className="expense-list">
        {costs.length === 0 ? (
          <p className="py-1 text-center text-sm text-muted-foreground">No expenses recorded</p>
        ) : (
          <ul className="expense-rows">
            {costs.map((cost) => (
              <li key={cost.id} className="expense-row">
                <CostCategoryIcon category={cost.category} className="size-4 shrink-0 text-muted-foreground" />
                <span className="expense-row-category">{getCategoryLabel(cost.category)}</span>
                <span className="expense-row-amount"><PrivateValue size="sm">{formatMinorUnits(cost.amount_minor)}</PrivateValue></span>
                {cost.note && <span className="expense-row-note">{cost.note}</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="expense-list-actions">
          <Button ref={addButton} type="button" variant="outline" onClick={() => start('add')}
            className="expense-add border-dashed bg-transparent text-muted-foreground hover:text-foreground">
            <Plus aria-hidden="true" />Add expense
          </Button>
          {costs.length > 0 && (
            <Button type="button" variant="outline" onClick={() => start('edit')}>
              <Pencil aria-hidden="true" />Edit expenses
            </Button>
          )}
        </div>
      </div>
    )
  }

  const visible = drafts.filter((draft) => !draft.removed)
  const total = draftTotal(drafts)
  return (
    <div className="expense-editor" aria-busy={saving}>
      <ul className="expense-drafts" aria-label="Expenses being edited">
        {drafts.map((draft, index) => {
          const number = visible.indexOf(draft) + 1
          return draft.removed ? (
            <li key={draft.key} className="expense-draft" data-state="removed">
              <span className="expense-draft-removed">
                <CostCategoryIcon category={draft.original!.category} className="size-4 shrink-0" />
                <s>{getCategoryLabel(draft.original!.category)}</s>
                <PrivateValue size="sm"><s>{formatMinorUnits(draft.original!.amount_minor)}</s></PrivateValue>
                <Badge variant="danger">Will be removed</Badge>
              </span>
              <Button type="button" variant="ghost" size="sm" disabled={saving}
                ref={register(`${draft.key}:amount`)}
                onClick={() => { focusTarget.current = `${draft.key}:amount`; update(draft.key, { removed: false }) }}>
                <RotateCcw aria-hidden="true" />Undo
              </Button>
            </li>
          ) : (
            <DraftRow key={draft.key} draft={draft} number={number} saving={saving} register={register}
              error={showErrors ? draftError(draft) : null}
              onChange={(change) => update(draft.key, change)}
              onRemove={() => remove(draft, index)}
              onEnterFromNote={() => {
                const next = drafts.slice(index + 1).find((item) => !item.removed)
                if (next) fields.get(`${next.key}:amount`)?.focus()
                else addAnother()
              }} />
          )
        })}
      </ul>
      <Button ref={register('add-another')} type="button" variant="outline" disabled={saving} onClick={addAnother}
        className="w-full justify-start border-dashed bg-transparent text-muted-foreground hover:text-foreground">
        <Plus aria-hidden="true" />Add another expense
      </Button>
      <div className="expense-editor-footer">
        <p className="expense-editor-summary">
          <span>Total <strong><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></strong></span>
          <span className="text-muted-foreground">{changeSummary(drafts)}</span>
        </p>
        {error && (
          <Alert tone="danger">
            <p>{error.message}</p>
            {error.stale && (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void reload()}>Reload expenses</Button>
            )}
          </Alert>
        )}
        <div className="expense-editor-buttons">
          <Button type="button" variant="outline" disabled={saving} onClick={requestCancel}>Cancel</Button>
          <Button type="button" loading={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>
      <ConfirmDialog open={discardOpen || guard.pending} onOpenChange={(open) => { if (open) return; setDiscardOpen(false); guard.stay() }}
        title="Discard changes?" description={`Your expense changes for this ${subject} have not been saved.`}
        cancelLabel="Keep editing" confirmLabel="Discard" onConfirm={() => { if (guard.pending) guard.leave(); else finish() }} />
    </div>
  )
}

function DraftRow({ draft, number, saving, error, register, onChange, onRemove, onEnterFromNote }: {
  draft: ExpenseDraft
  number: number
  saving: boolean
  error: string | null
  register: (id: string) => (element: HTMLElement | null) => void
  onChange: (change: Partial<ExpenseDraft>) => void
  onRemove: () => void
  onEnterFromNote: () => void
}) {
  const state = draftState(draft)
  const errorId = `${draft.key}-error`
  const { revealed } = useFinancialPrivacy()
  const amount = (
    <Input ref={register(`${draft.key}:amount`)} type="text" inputMode="decimal" enterKeyHint="next" placeholder="0.00"
      value={draft.amount} disabled={saving} className="pl-6"
      aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
      onChange={(event) => onChange({ amount: event.target.value })}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        document.getElementById(`${draft.key}-note`)?.focus()
      }} />
  )
  return (
    <li className="expense-draft" data-state={state}>
      <div className="expense-draft-main">
        <NativeSelect ref={register(`${draft.key}:category`)} aria-label={`Category, expense ${number}`} value={draft.category}
          disabled={saving} wrapperClassName="expense-draft-category"
          onChange={(event) => onChange({ category: event.target.value as CostCategory })}>
          {COST_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
        </NativeSelect>
        <div className="expense-draft-amount">
          {draft.original ? (
            <ConcealableField label={`Amount, expense ${number}`} hideLabel>{amount}</ConcealableField>
          ) : (
            <Field label={`Amount, expense ${number}`} hideLabel>{amount}</Field>
          )}
          {(revealed || !draft.original) && <span aria-hidden="true" className="expense-draft-currency">$</span>}
        </div>
        <IconButton type="button" label={draft.original ? `Remove expense ${number}` : `Discard new expense ${number}`}
          disabled={saving} onClick={onRemove} className="text-muted-foreground hover:bg-danger/12 hover:text-danger">
          {draft.original ? <Trash2 /> : <X />}
        </IconButton>
      </div>
      <div className="expense-draft-note">
        <Input id={`${draft.key}-note`} type="text" placeholder="Note (optional)" aria-label={`Note, expense ${number}`}
          enterKeyHint="next" maxLength={200} value={draft.note} disabled={saving}
          onChange={(event) => onChange({ note: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            onEnterFromNote()
          }} />
        {state === 'new' && <Badge variant="info">New</Badge>}
        {state === 'edited' && <Badge variant="warning">Edited</Badge>}
      </div>
      {error && <p id={errorId} className="text-xs font-medium text-danger">{error}</p>}
    </li>
  )
}
