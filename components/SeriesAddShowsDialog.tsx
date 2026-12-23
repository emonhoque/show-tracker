'use client'

import { SeriesShowList, useSeriesShowPicker } from '@/components/SeriesShowPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  seriesId: string
  seriesName: string
  onAdded: () => void
}

/** Adds existing shows that belong to no series to this one (SeriesShowPicker). */
export function SeriesAddShowsDialog(props: Props) {
  return <Form key={String(props.open)} {...props} />
}

function Form({ open, onOpenChange, seriesId, seriesName, onAdded }: Props) {
  const picker = useSeriesShowPicker({ active: open, seriesId, onAdded: () => { onAdded(); onOpenChange(false) } })
  const { query, setQuery, selected, saving, save, saveLabel, error } = picker

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent size="picker" busy={saving}>
        <DialogHeader tools={<SearchField value={query} onValueChange={setQuery} label="Search shows to add" placeholder="Title, venue or city" />}>
          <DialogTitle>Add existing shows</DialogTitle>
          <DialogDescription>Choose ungrouped shows to add to “{seriesName}”.</DialogDescription>
        </DialogHeader>
        <DialogBody aria-live="polite">
          <SeriesShowList picker={picker} />
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void save()} disabled={selected.size === 0} loading={saving}>{saveLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
