'use client'

import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { loadLettering } from '@/components/journal/fonts'
import { useJournalHost } from '@/components/journal/JournalHost'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import { codeOf, type CardSummary } from '@/lib/journal/client'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { saveYear } from '@/lib/journal/pictures-zip'

/** Every card as an image and the photos on it, one file for each year. */
export function PicturesDialog({ cards, years, onClose }: { cards: readonly CardSummary[]; years: readonly [string, number][]; onClose: () => void }) {
  const { api } = useJournalHost(), { showToast } = useToast(), [making, setMaking] = useState<{ year: string; done: number; all: number } | null>(null), [error, setError] = useState('')
  const stop = useRef(new AbortController())
  useEffect(() => () => stop.current.abort(), [])
  const make = async (year: string) => {
    const own = cards.filter(({ facts }) => facts.day.startsWith(year)), run = stop.current = new AbortController()
    setError('')
    setMaking({ year, done: 0, all: own.length })
    try {
      const { missing } = await saveYear({ year, cards: own, api, signal: run.signal, onProgress: (done) => setMaking({ year, done, all: own.length }), prepare: (words, facts) => Promise.all([loadLettering(words), loadStamp(facts).catch(() => {})]) })
      showToast({ title: `Pictures of ${year} saved`, type: 'success', ...(missing > 0 && { description: `${missing} ${missing === 1 ? 'photo is' : 'photos are'} missing and could not be included.` }) })
    } catch (problem) { if (!run.signal.aborted) setError(codeOf(problem) === 'offline' ? 'The connection was lost. Try again.' : 'The file could not be made. Try again.') }
    setMaking(null)
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>Download pictures</DialogTitle>
          <DialogDescription>A ZIP file for each year, with every card as an image and the photos on it. Your words are in the export of your data.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="jg-files">
            {years.map(([year, count]) => (
              <li key={year}>
                <span><b>{year}</b><small>{count} {count === 1 ? 'card' : 'cards'}</small></span>
                <Button variant="outline" aria-label={`Download the pictures of ${year}`} loading={making?.year === year} disabled={making !== null} onClick={() => void make(year)}>{making?.year !== year && <Download aria-hidden="true" />}{making?.year === year ? `${Math.min(making.done + 1, making.all)} of ${making.all}` : 'Download'}</Button>
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter error={error}><Button variant="outline" onClick={onClose}>{making ? 'Stop' : 'Close'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
