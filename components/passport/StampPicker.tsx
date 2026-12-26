'use client'

// Choosing the Passport stamp of a venue (FT-0382): the row in the venue's edit form and the step it opens inside the same dialog.
// Loaded only for an administrator. The previews are clean print with the venue's own name; ink and wear come with the real stamp.

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { drawPreview, holdsName } from '@/components/passport/stamp-art'
import { loadStampArt, stampArt } from '@/components/passport/stamp-designs'
import { STAMP_FONTS, stampLettering } from '@/components/passport/stamp-fonts'
import { cityCode } from '@/lib/passport-codes'
import { STAMP_DESIGNS, stampDesign, type StampVenue } from '@/lib/passport-stamps'
import '@/components/passport/stamp-picker.css'

/** The words of a preview. */
export interface StampSubject { name: string; city: string; country: string | null }
/** A chosen design, and the venue that gets this venue's design in return. */
export interface StampChoice { design: number; swap: StampVenue | null }

/** A date with no meaning: a preview shows where the first visit will stand. */
const SAMPLE_DAY = '2026-06-20'
const wordsOf = ({ name, city, country }: StampSubject) => {
  const town = city.split(',')[0].trim()
  return { name: name.trim() || 'Venue', city: town, code: cityCode(town, country), shows: [{ printed: SAMPLE_DAY }] }
}
export const titleOf = (design: number) => stampDesign(design)?.title ?? 'Unknown'

/** Draws a design once it is near the window. */
export function StampPreview({ design, subject }: { design: number; subject: StampSubject }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { name, city, country } = subject
  useEffect(() => {
    const node = canvas.current
    if (!node) return
    let gone = false
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      void Promise.all([stampLettering(), loadStampArt([design])]).then(() => {
        if (gone) return
        node.width = node.height = Math.round(Math.max(node.clientWidth, 72) * Math.min(window.devicePixelRatio || 1, 3))
        drawPreview(node, design, wordsOf({ name, city, country }), STAMP_FONTS)
      })
    }, { rootMargin: '200px' })
    observer.observe(node)
    return () => { gone = true; observer.disconnect() }
  }, [design, name, city, country])
  return <span className="stamp-paper" aria-hidden="true"><canvas ref={canvas} style={{ rotate: `${stampDesign(design)?.rotation ?? 0}deg` }} /></span>
}

/** The row in the form: what the venue has, or will have once it is saved. */
export function StampField({ subject, current, choice, failed, disabled, returned, onOpen, onRetry }: {
  subject: StampSubject
  /** The stored design; null while it is read. */
  current: number | null
  choice: StampChoice | null
  failed: boolean
  disabled: boolean
  /** The step was just left: its button takes the keyboard again. */
  returned: boolean
  onOpen: () => void
  onRetry: () => void
}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (returned) button.current?.focus() }, [returned])
  const design = choice?.design ?? current
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-note`} data-field="stamp" className="grid gap-1.5">
      <span id={`${id}-label`} className="text-sm font-medium leading-snug">Passport stamp</span>
      <div className="stamp-field">
        {design === null ? <span className="stamp-paper" aria-hidden="true" /> : <StampPreview design={design} subject={subject} />}
        <p className="stamp-field-name">{failed ? 'Could not load the stamp.' : design === null ? 'Loading…' : titleOf(design)}</p>
        {failed
          ? <Button type="button" variant="outline" disabled={disabled} onClick={onRetry}>Try again</Button>
          : <Button ref={button} type="button" variant="outline" disabled={disabled || current === null} onClick={onOpen}>Change<span className="sr-only"> stamp</span></Button>}
      </div>
      <p id={`${id}-note`} className="text-xs text-muted-foreground">
        {choice?.swap && current !== null
          ? `When you save, ${choice.swap.name} gets ${titleOf(current)} instead.`
          : 'Every member who has been here has this stamp in their Passport.'}
      </p>
    </div>
  )
}

interface Option { design: number; title: string; holders: StampVenue[]; swap: StampVenue | null; blocked: boolean }

/** The step: every design that holds the venue's name, the free ones first. */
export function StampPanel({ venueId, subject, current, venues, choice, onChoose, onBack, saving }: {
  venueId: string
  subject: StampSubject
  current: number
  venues: readonly StampVenue[]
  choice: StampChoice | null
  /** Null for the design the venue already has. */
  onChoose: (choice: StampChoice | null) => void
  onBack: () => void
  /** Set where the panel is a window of its own and the choice is saved at once; `onChoose` then decides when it closes. */
  saving?: { busy: boolean; error: string }
}) {
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState(choice?.design ?? current)
  useEffect(() => {
    let gone = false
    void Promise.all([stampLettering(), loadStampArt(STAMP_DESIGNS.map(({ id }) => id))]).then(() => { if (!gone) setReady(true) })
    return () => { gone = true }
  }, [])

  const options: Option[] = !ready ? [] : STAMP_DESIGNS
    .filter(({ id }) => id === current || (stampArt(id) && holdsName(id, subject.name, STAMP_FONTS)))
    .map(({ id, title }) => {
      const holders = id === current ? [] : venues.filter((venue) => venue.stamp_design === id && venue.id !== venueId)
      const swap = holders.find((venue) => holdsName(current, venue.name, STAMP_FONTS)) ?? null
      return { design: id, title, holders, swap, blocked: holders.length > 0 && !swap }
    })
  const free = options.filter((option) => option.holders.length === 0).sort((a, b) => Number(b.design === current) - Number(a.design === current))
  const taken = options.filter((option) => option.holders.length > 0)
  const left = STAMP_DESIGNS.length - options.length
  const picked = options.find((option) => option.design === selected)

  const grid = (list: Option[]) => (
    <div className="stamp-grid">
      {list.map(({ design, title, holders, blocked }) => (
        <label key={design} className="stamp-option" data-focus-proxy="">
          <input type="radio" name="venue-stamp" value={design} checked={selected === design} disabled={blocked || saving?.busy} onChange={() => setSelected(design)} />
          <StampPreview design={design} subject={subject} />
          <span className="stamp-option-name">{title}</span>
          {design === current && <span className="stamp-option-venue">Current</span>}
          {holders.length > 0 && (
            <span className="stamp-option-venue">
              {holders[0].name}{holders.length > 1 && ` and ${holders.length - 1} more`}{blocked && '. Its name does not fit the current stamp.'}
            </span>
          )}
        </label>
      ))}
    </div>
  )

  return (
    <>
      <DialogHeader>
        <div className="flex items-start gap-1 text-left">
          {!saving && (
            <Button type="button" variant="ghost" size="icon" className="-ms-2 -mt-2 flex-none" aria-label="Back to the venue" autoFocus onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
            </Button>
          )}
          <div className="min-w-0 flex-1">
            <DialogTitle>Passport stamp</DialogTitle>
            <DialogDescription>{subject.name.trim()}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      <DialogBody>
        {!ready ? <p className="flex items-center gap-2 text-sm" role="status"><Spinner />Loading the stamps…</p> : (
          <>
            <fieldset className="stamp-choices">
              <legend>Free</legend>
              {grid(free)}
            </fieldset>
            {taken.length > 0 && (
              <fieldset className="stamp-choices">
                <legend>Used by another venue</legend>
                <p className="mt-1 text-xs text-muted-foreground">Choose one and the two venues swap stamps.</p>
                {grid(taken)}
              </fieldset>
            )}
            {left > 0 && <p className="text-xs text-muted-foreground">{left === 1 ? '1 design is' : `${left} designs are`} left out because this venue’s name would be too small to read.</p>}
          </>
        )}
      </DialogBody>
      {picked?.swap && <p className="stamp-swap" role="status">{picked.swap.name} gets {titleOf(current)} instead.</p>}
      <DialogFooter {...(saving && { error: saving.error })}>
        <Button type="button" variant="outline" disabled={saving?.busy} onClick={onBack}>{saving ? 'Cancel' : 'Back'}</Button>
        <Button type="button" disabled={!picked || saving?.busy} loading={saving?.busy} onClick={() => {
          if (!picked) return
          onChoose(picked.design === current ? null : { design: picked.design, swap: picked.swap })
          if (!saving) onBack()
        }}>{saving?.busy ? 'Saving…' : 'Use this stamp'}</Button>
      </DialogFooter>
    </>
  )
}
