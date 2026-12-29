'use client'

import { useState } from 'react'
import { SeriesShowList, useSeriesShowPicker } from '@/components/SeriesShowPicker'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  seriesId: string
  seriesName: string
  onAdded: (count: number) => void
}

/** Adds existing shows that belong to no series to this one (SeriesShowPicker). */
export function SeriesAddShowsDialog(props: Props) {
  return <Form key={String(props.open)} {...props} />
}

function Form({ open, onOpenChange, seriesId, seriesName, onAdded }: Props) {
  const picker = useSeriesShowPicker({ active: open, seriesId, onAdded: (count) => { onAdded(count); onOpenChange(false) } })
  const { query, setQuery, selected, saving, save, saveLabel, error } = picker

  const [discardOpen, setDiscardOpen] = useState(false)
  const chosen = selected.size > 0
  const requestClose = () => {
    if (saving) return
    if (chosen) setDiscardOpen(true)
    else onOpenChange(false)
  }
  const askFirst = (event: Event) => { if (chosen) { event.preventDefault(); requestClose() } }

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
      <DialogContent size="picker" busy={saving} onEscapeKeyDown={askFirst} onInteractOutside={askFirst}>
        <DialogHeader tools={<SearchField value={query} onValueChange={setQuery} label="Search shows to add" placeholder="Title, venue or city" />}>
          <DialogTitle>Add existing shows</DialogTitle>
          <DialogDescription>Choose ungrouped shows to add to “{seriesName}”.</DialogDescription>
        </DialogHeader>
        <DialogBody aria-live="polite">
          <SeriesShowList picker={picker} />
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void save()} disabled={selected.size === 0} loading={saving}>{saveLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} unsaved={open && Boolean(chosen)} onOpenChange={setDiscardOpen} subject="group" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
