'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, Switch } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { DAY_OF_DETAILS_MAX } from '@/lib/companion/schedule'
import { failureText } from '@/lib/failure-text'

/*
 * The administrator's day-of information for one show (FT-0172): "Know before you go" text (bag and ID policy, entry,
 * parking, transit notes) and whether the companion opens in the navigation by itself on the day.
 */
export function DayOfDetailsDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  showTitle: string
  details: string | null
  autoTab: boolean
  /** The navigation entry this show opens: Concert, or Festival for a festival day. */
  tabLabel?: 'Concert' | 'Festival'
  onSaved: () => void
}) {
  return props.open ? <DayOfDetailsForm {...props} /> : null
}

function DayOfDetailsForm({ open, onOpenChange, showId, showTitle, details: detailsNow, autoTab: autoTabNow, tabLabel = 'Concert', onSaved }: Parameters<typeof DayOfDetailsDialog>[0]) {
  // As it stood when the form opened. The page may read its record again behind an open form, and what nobody touched here must not then count as changed.
  const [{ details, autoTab }] = useState({ details: detailsNow, autoTab: autoTabNow })
  const [text, setText] = useState(details ?? '')
  const [auto, setAuto] = useState(autoTab)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const close = () => { if (text !== (details ?? '') || auto !== autoTab) setDiscardOpen(true); else onOpenChange(false) }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (text.trim().length > DAY_OF_DETAILS_MAX) return setError(`Keep it to ${DAY_OF_DETAILS_MAX.toLocaleString('en-US')} characters.`)
    const changes = { details: text !== (details ?? '') ? text : undefined, auto_tab: auto !== autoTab ? auto : undefined }
    if (changes.details === undefined && changes.auto_tab === undefined) return onOpenChange(false)
    setSaving(true)
    try {
      const response = await fetch(`/api/shows/${showId}/companion`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes), // only what was changed here
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the day-of information.')
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(failureText(caught, 'Could not save the day-of information.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) close() }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>Know before you go</DialogTitle>
          <DialogDescription>What members should know before {showTitle}. Every member can read it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody>
            <div className="grid gap-4">
              <Field label="Information" description={`${text.trim().length.toLocaleString('en-US')} of ${DAY_OF_DETAILS_MAX.toLocaleString('en-US')} characters`}>
                <Textarea rows={7} value={text} onChange={(event) => setText(event.target.value)}
                  placeholder="Bag policy, ID, entry, parking, the nearest station…" />
              </Field>
              <label className="flex min-h-[var(--control-height)] items-center justify-between gap-4">
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium">Open in the navigation on the day</span>
                  <span className="text-sm text-muted-foreground">{tabLabel === 'Festival'
                    ? 'Members marked Going get a Festival tab on this day. Turned off, this day no longer opens it; the other days still do.'
                    : 'Members marked Going get a Concert tab while the show is on.'}</span>
                </span>
                <Switch checked={auto} onCheckedChange={setAuto} aria-label="Open in the navigation on the day" />
              </label>
            </div>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={close} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>Save</Button>
          </DialogFooter>
        </form>
        <DiscardConfirmDialog open={discardOpen} unsaved={open && (text !== (details ?? '') || auto !== autoTab)} onOpenChange={setDiscardOpen} subject="information" onDiscard={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
