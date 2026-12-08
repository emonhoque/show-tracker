'use client'

import React, { useState, useRef, useCallback, useId } from 'react'
import Image from 'next/image'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { NativeSelect } from '@/components/ui/select'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { Pencil, Trash2, Plus, X, Check, ChevronDown, Music, DollarSign, Users } from 'lucide-react'
import { ImageModal } from '@/components/ImageModal'
import {
  COST_CATEGORIES,
  getCategoryLabel,
  parseAmountToMinorUnits,
  formatMinorUnits,
  formatMinorToDecimal,
  type MyShowStatus,
  type ShowCost,
  type CostCategory,
} from '@/lib/costs'
import { ConcealableField, PrivateValue, useFinancialPrivacy } from '@/components/FinancialPrivacy'

interface AddCostRowProps {
  showId: string
  onCostAdded: (cost: ShowCost) => void
}

export function AddCostRow({ showId, onCostAdded }: AddCostRowProps) {
  const [category, setCategory] = useState<string>('ticket')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const amountRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

  const handleSubmit = useCallback(async () => {
    setError(null)

    const minorUnits = parseAmountToMinorUnits(amount)
    if (minorUnits === null) {
      setError('Enter a valid positive amount')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/shows/${showId}/costs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          amount_minor: minorUnits,
          note: note.trim() || null,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not add the expense')
      }

      const newCost = await res.json()
      onCostAdded(newCost)
      showToast({ title: 'Expense added', type: 'success' })

      setAmount('')
      setNote('')
      setError(null)
      setTimeout(() => amountRef.current?.focus(), 50)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add the expense'
      setError(message)
      showToast({ title: 'Expense not saved', description: message, type: 'error' })
    } finally {
      setSubmitting(false)
    }
  }, [amount, category, note, showId, onCostAdded, showToast])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleSubmit()
    }
    if (e.key === 'Escape') {
      setExpanded(false)
      setAmount('')
      setNote('')
      setError(null)
    }
  }

  if (!expanded) {
    return (
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setExpanded(true)
          setTimeout(() => amountRef.current?.focus(), 50)
        }}
        className="w-full justify-start border-dashed bg-transparent text-muted-foreground hover:text-foreground"
      >
        <Plus />
        Add cost
      </Button>
    )
  }

  return (
    <div className="space-y-2 p-3 bg-muted/30 rounded-control border border-border" onKeyDown={handleKeyDown}>
      <div className="flex flex-col sm:flex-row gap-2">
        <NativeSelect
          aria-label="Cost category"
          value={category}
          onChange={e => setCategory(e.target.value)}
          wrapperClassName="sm:w-44"
        >
          {COST_CATEGORIES.map(cat => (
            <option key={cat.value} value={cat.value}>{cat.label}</option>
          ))}
        </NativeSelect>

        <div className="flex-1 relative">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">
            $
          </span>
          <Input
            ref={amountRef}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={e => {
              setAmount(e.target.value)
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-label="Amount"
            className="pl-6"
            disabled={submitting}
          />
        </div>
      </div>

      <div className="flex gap-2">
        <Input
          type="text"
          placeholder="Note (optional)"
          value={note}
          onChange={e => setNote(e.target.value)}
          className="flex-1"
          maxLength={200}
          disabled={submitting}
        />

        <IconButton
          label="Add expense"
          variant="default"
          onClick={handleSubmit}
          loading={submitting}
          disabled={!amount}
        >
          {!submitting && <Check />}
        </IconButton>
        <IconButton
          label="Cancel"
          variant="outline"
          onClick={() => {
            setExpanded(false)
            setAmount('')
            setNote('')
            setError(null)
          }}
        >
          <X />
        </IconButton>
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-danger">{error}</p>
      )}
    </div>
  )
}

interface EditCostRowProps {
  cost: ShowCost
  onCostUpdated: (cost: ShowCost) => void
  onCancel: () => void
}

export function EditCostRow({ cost, onCostUpdated, onCancel }: EditCostRowProps) {
  const [category, setCategory] = useState(cost.category)
  const [amount, setAmount] = useState(formatMinorToDecimal(cost.amount_minor))
  const [note, setNote] = useState(cost.note || '')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const { showToast } = useToast()
  const { revealed } = useFinancialPrivacy()

  const handleSubmit = useCallback(async () => {
    setError(null)

    const minorUnits = parseAmountToMinorUnits(amount)
    if (minorUnits === null) {
      setError('Enter a valid positive amount')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/costs/${cost.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          amount_minor: minorUnits,
          note: note.trim() || null,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not update the expense')
      }

      const updatedCost = await res.json()
      onCostUpdated(updatedCost)
      showToast({ title: 'Expense updated', type: 'success' })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update the expense'
      setError(message)
      showToast({ title: 'Expense not saved', description: message, type: 'error' })
    } finally {
      setSubmitting(false)
    }
  }, [amount, category, note, cost.id, onCostUpdated, showToast])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      handleSubmit()
    }
    if (e.key === 'Escape') {
      onCancel()
    }
  }

  return (
    <div className="space-y-2 p-3 bg-muted/40 rounded-control border border-border" onKeyDown={handleKeyDown}>
      <div className="flex flex-col sm:flex-row gap-2">
        <NativeSelect
          aria-label="Cost category"
          value={category}
          onChange={e => setCategory(e.target.value as CostCategory)}
          wrapperClassName="sm:w-44"
        >
          {COST_CATEGORIES.map(cat => (
            <option key={cat.value} value={cat.value}>{cat.label}</option>
          ))}
        </NativeSelect>

        <div className="flex-1 relative">
          {revealed && (
            <span aria-hidden="true" className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">
              $
            </span>
          )}
          <ConcealableField label="Amount" hideLabel>
            <Input
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={e => {
                setAmount(e.target.value)
                setError(null)
              }}
              aria-invalid={error ? true : undefined}
              className="pl-6"
              disabled={submitting}
            />
          </ConcealableField>
        </div>
      </div>

      <div className="flex gap-2">
        <Input
          type="text"
          placeholder="Note (optional)"
          value={note}
          onChange={e => setNote(e.target.value)}
          className="flex-1"
          maxLength={200}
          disabled={submitting}
        />

        <IconButton label="Save changes" variant="default" onClick={handleSubmit} loading={submitting} disabled={!amount}>
          {!submitting && <Check />}
        </IconButton>
        <IconButton label="Cancel" variant="outline" onClick={onCancel}>
          <X />
        </IconButton>
      </div>

      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  )
}

interface DeleteCostDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  cost: ShowCost | null
  onDeleted: (costId: string) => void
}

export function DeleteCostDialog({ open, onOpenChange, cost, onDeleted }: DeleteCostDialogProps) {
  const [loading, setLoading] = useState(false)
  const { showToast } = useToast()

  const handleConfirm = async () => {
    if (!cost) return
    setLoading(true)
    try {
      const res = await fetch(`/api/costs/${cost.id}`, {
        method: 'DELETE',
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not delete the expense')
      }

      onDeleted(cost.id)
      onOpenChange(false)
      showToast({ title: 'Expense deleted', type: 'success' })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not delete the expense'
      showToast({ title: 'Expense not deleted', description: message, type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete expense?"
      description={
        cost && (
          <>
            This {getCategoryLabel(cost.category)} expense of{' '}
            <strong><PrivateValue size="sm">{formatMinorUnits(cost.amount_minor)}</PrivateValue></strong>{' '}
            will be deleted. This cannot be undone.
          </>
        )
      }
      confirmLabel="Delete"
      loadingLabel="Deleting…"
      loading={loading}
      onConfirm={handleConfirm}
    />
  )
}

interface CostItemRowProps {
  cost: ShowCost
  onUpdated: (cost: ShowCost) => void
  onDelete: (cost: ShowCost) => void
}

export function CostItemRow({ cost, onUpdated, onDelete }: CostItemRowProps) {
  const [editing, setEditing] = useState(false)

  if (editing) {
    return (
      <EditCostRow
        cost={cost}
        onCostUpdated={(updated) => {
          onUpdated(updated)
          setEditing(false)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  }

  return (
    <div className="px-3 py-2 text-sm hover:bg-muted/30 rounded-control group">
      <div className="flex items-center gap-2">
        <CostCategoryIcon category={cost.category} className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground min-w-[80px]">
          {getCategoryLabel(cost.category)}
        </span>
        <span className="font-medium flex-1">
          <PrivateValue size="sm">{formatMinorUnits(cost.amount_minor)}</PrivateValue>
        </span>
        <div className="flex gap-1 opacity-100 transition-opacity sm:opacity-0 sm:focus-within:opacity-100 sm:group-hover:opacity-100">
          <IconButton label="Edit expense" size="icon-sm" onClick={() => setEditing(true)} className="text-muted-foreground">
            <Pencil />
          </IconButton>
          <IconButton label="Delete expense" size="icon-sm" onClick={() => onDelete(cost)} className="text-muted-foreground hover:bg-danger/12 hover:text-danger">
            <Trash2 />
          </IconButton>
        </div>
      </div>
      {cost.note && (
        <p className="text-xs text-muted-foreground mt-0.5 pl-1 break-words">
          {cost.note}
        </p>
      )}
    </div>
  )
}

interface ShowCostsCardProps {
  show: {
    id: string
    title: string
    date_time: string
    venue: string
    city: string
    poster_url?: string | null
    show_artists?: Array<{ artist: string; position: string; image_url?: string }>
    costs: ShowCost[]
    total_cents: number
    my_status: MyShowStatus
    rsvps: {
      going: string[]
      maybe: string[]
      not_going: string[]
    }
  }
  isPast: boolean
  onCostsChanged: () => void
}

/**
 * What the member's own state is for a show that is not an attended or planned-to-attend one, so a
 * missed, undecided or RSVP-less show listed for its expenses is not mistaken for an attended show.
 * A Going show shows no label: past Going is attended, upcoming Going is the plan.
 */
export function showStatusLabel(isPast: boolean, status: MyShowStatus): string | null {
  if (status === 'going') return null
  if (isPast) return 'Didn’t go'
  if (status === 'maybe') return 'Maybe'
  if (status === 'not_going') return 'Not going'
  return 'No RSVP'
}

export function ShowCostsCard({ show, isPast, onCostsChanged }: ShowCostsCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [costs, setCosts] = useState<ShowCost[]>(show.costs)
  const [deletingCost, setDeletingCost] = useState<ShowCost | null>(null)
  const [posterOpen, setPosterOpen] = useState(false)
  const panelId = useId()

  // Resync local costs when the parent passes a new list (adjusted during render)
  const [prevShowCosts, setPrevShowCosts] = useState(show.costs)
  if (show.costs !== prevShowCosts) {
    setPrevShowCosts(show.costs)
    setCosts(show.costs)
  }

  const showDate = new Date(show.date_time)
  const dateStr = showDate.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
  const timeStr = showDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })

  const totalCents = costs.reduce((acc, cost) => acc + cost.amount_minor, 0)

  const handleCostAdded = (newCost: ShowCost) => {
    setCosts(prev => [...prev, newCost])
    onCostsChanged()
  }

  const handleCostUpdated = (updatedCost: ShowCost) => {
    setCosts(prev => prev.map(c => c.id === updatedCost.id ? updatedCost : c))
    onCostsChanged()
  }

  const handleCostDeleted = (costId: string) => {
    setCosts(prev => prev.filter(c => c.id !== costId))
    onCostsChanged()
  }

  const headliners = show.show_artists?.filter(a => a.position === 'Headliner') || []
  const supports = show.show_artists?.filter(a => a.position !== 'Headliner') || []
  const attendees = show.rsvps?.going || []
  const statusLabel = showStatusLabel(isPast, show.my_status)

  return (
    <>
      <div className="cost-show-card focus-inset-stack bg-card rounded-card border border-border overflow-hidden">
        <div className="flex items-center hover:bg-muted/30 transition-colors">
          {show.poster_url && (
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              aria-label={`View poster for ${show.title}`}
              className="ml-3 my-2.5 shrink-0 rounded-control overflow-hidden cursor-pointer hover:opacity-80 transition-opacity"
            >
              <Image
                src={show.poster_url}
                alt=""
                width={56}
                height={56}
                className="w-14 h-14 object-cover"
              />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            aria-controls={panelId}
            className="flex-1 min-w-0 flex items-center gap-3 py-2.5 px-3 text-left cursor-pointer"
          >
            {!show.poster_url && (
              <div className="w-14 h-14 rounded-control bg-muted flex items-center justify-center shrink-0" aria-hidden="true">
                <Music className="w-6 h-6 text-muted-foreground" />
              </div>
            )}

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="font-semibold text-foreground">{show.title}</h3>
                {statusLabel && <Badge variant="outline">{statusLabel}</Badge>}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {dateStr} · {timeStr}
              </p>
              <p className="text-xs text-muted-foreground">
                {show.venue}, {show.city}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {totalCents > 0 && (
                <span className="text-sm font-medium text-muted-foreground">
                  <PrivateValue size="sm">{formatMinorUnits(totalCents)}</PrivateValue>
                </span>
              )}
              <ChevronDown aria-hidden="true" className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
            </div>
          </button>
        </div>

        {expanded && (
          <div id={panelId} className="border-t border-border">
            {/* Artists */}
            {show.show_artists && show.show_artists.length > 0 && (
              <div className="px-4 py-3 border-b border-border">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                  <Music className="w-3.5 h-3.5" />
                  Artists
                </div>
                <div className="flex flex-wrap gap-2">
                  {headliners.map(a => (
                    <div key={a.artist} className="flex items-center gap-1.5 px-2 py-1 rounded-chip bg-primary/10 border border-primary/20">
                      {a.image_url ? (
                        <Image src={a.image_url} alt={a.artist} width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
                          <Music className="w-2.5 h-2.5 text-muted-foreground" />
                        </div>
                      )}
                      <span className="text-sm font-medium">{a.artist}</span>
                    </div>
                  ))}
                  {supports.map(a => (
                    <div key={a.artist} className="flex items-center gap-1.5 px-2 py-1 rounded-chip bg-muted/50 border border-border">
                      {a.image_url ? (
                        <Image src={a.image_url} alt={a.artist} width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
                          <Music className="w-2.5 h-2.5 text-muted-foreground" />
                        </div>
                      )}
                      <span className="text-sm text-muted-foreground">{a.artist}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Attendees */}
            {attendees.length > 0 && (
              <div className="px-4 py-3 border-b border-border">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                  <Users className="w-3.5 h-3.5" />
                  {isPast ? 'Who went' : 'Who’s going'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {attendees.map((name, index) => (
                    <Badge key={name + index} variant="success" className="rounded-full px-2 font-medium">
                      {name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Costs */}
            <div className="px-4 py-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                <DollarSign className="w-3.5 h-3.5" />
                Costs
                {totalCents > 0 && (
                  <span className="ml-auto text-sm font-semibold text-foreground">
                    <PrivateValue size="sm">{formatMinorUnits(totalCents)}</PrivateValue>
                  </span>
                )}
              </div>

              <div className="space-y-1">
                {costs.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-1">
                    No costs recorded
                  </p>
                )}

                {costs.map(cost => (
                  <CostItemRow
                    key={cost.id}
                    cost={cost}
                    onUpdated={handleCostUpdated}
                    onDelete={setDeletingCost}
                  />
                ))}

                <AddCostRow
                  showId={show.id}
                  onCostAdded={handleCostAdded}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      <DeleteCostDialog
        open={!!deletingCost}
        onOpenChange={(open) => { if (!open) setDeletingCost(null) }}
        cost={deletingCost}
        onDeleted={handleCostDeleted}
      />

      {show.poster_url && (
        <ImageModal
          open={posterOpen}
          onOpenChange={setPosterOpen}
          src={show.poster_url}
          alt={`${show.title} poster`}
        />
      )}
    </>
  )
}
