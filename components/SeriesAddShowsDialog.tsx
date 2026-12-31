'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { SeriesShowFilters, SeriesShowList, SeriesShowMoves, useSeriesShowPicker } from '@/components/SeriesShowPicker'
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
  /** Offered when no show matches: the show may not exist yet. */
  onCreateShow?: () => void
}

/** Adds existing shows to this group (SeriesShowPicker): the ones without a group, or, after a question, from another one. */
export function SeriesAddShowsDialog(props: Props) {
  return <Form key={String(props.open)} {...props} />
}

function Form({ open, onOpenChange, seriesId, seriesName, onAdded, onCreateShow }: Props) {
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
        <DialogHeader tools={(
          <div className="grid gap-2">
            <SearchField value={query} onValueChange={setQuery} label="Search shows to add" placeholder="Title, venue, city or act" />
            <SeriesShowFilters picker={picker} />
          </div>
        )}>
          <DialogTitle>Add existing shows</DialogTitle>
          <DialogDescription>Choose shows to add to “{seriesName}”. A show can be in one group at a time.</DialogDescription>
        </DialogHeader>
        <DialogBody aria-live="polite">
          <SeriesShowList picker={picker} />
          {onCreateShow && picker.candidates?.length === 0 && !chosen && (
            <Button type="button" variant="outline" className="justify-self-start" onClick={onCreateShow}><Plus aria-hidden="true" />New show</Button>
          )}
        </DialogBody>
        <DialogFooter error={picker.moving ? undefined : error}>
          <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void save()} disabled={selected.size === 0} loading={saving}>{saveLabel}</Button>
        </DialogFooter>
        {/* Inside, so that asking is not a press outside this dialog. */}
        <SeriesShowMoves picker={picker} />
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} unsaved={open && Boolean(chosen)} onOpenChange={setDiscardOpen} subject="group" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
