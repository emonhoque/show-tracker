'use client'

// FT-0210: choose which of the member's own flyers the Poster Wall hangs, and in what priority. Plain buttons (earlier,
// later, leave out) so nothing depends on dragging. The wall takes the first flyers that fit the size (or every flyer
// kept, when the member asks to show all), so moving a flyer up promotes it and leaving one out lets the next take its place. The choice lives in the open dialog only.
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ArtworkFormatId } from '@/lib/artwork/formats'
import type { WallFlyer } from '@/lib/artwork/recap/poster-wall'
import { movePoster, showAllPosters, startSelection, togglePoster, wallPositions, type PosterSelection } from '@/lib/artwork/recap/selection'
import { WALL_CAP } from '@/lib/artwork/recap/flyers'

interface Props {
  pool: readonly WallFlyer[]
  selection: PosterSelection | null
  format: ArtworkFormatId
  allTime: boolean
  onChange: (next: PosterSelection | null) => void
}

/** The flyer's picture inside its small frame, whole and at its own ratio. */
function Thumb({ flyer }: { flyer: WallFlyer }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    const scale = Math.min(canvas.width / flyer.width, canvas.height / flyer.height)
    const w = flyer.width * scale
    const h = flyer.height * scale
    context.drawImage(flyer.image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
  }, [flyer])
  return <canvas ref={ref} className="recap-poster-thumb" width={72} height={96} aria-hidden="true" />
}

export function PosterPicker({ pool, selection, format, allTime, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [announce, setAnnounce] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const refocus = useRef<string | null>(null)
  const cap = WALL_CAP[format as keyof typeof WALL_CAP]
  // Untouched, the list shows the automatic choice first; nothing is changed until the member does something.
  const view = selection ?? startSelection(pool, cap, allTime)
  const hung = wallPositions(pool, selection, format as keyof typeof WALL_CAP, allTime)
  const hungAt = new Map(hung.map((index, place) => [index, place + 1]))

  useEffect(() => {
    if (!refocus.current) return
    // A control that has just become disabled (the flyer reached the top or bottom) cannot take focus: use the next enabled
    // control of the same row, so keyboard focus is never dropped.
    const target = list.current?.querySelector<HTMLButtonElement>(`[data-poster="${refocus.current}"]`)
    if (target && !target.disabled) target.focus()
    else list.current?.querySelector<HTMLButtonElement>(`[data-poster^="${refocus.current.split(':')[0]}:"]:not(:disabled)`)?.focus()
    refocus.current = null
  })

  if (pool.length < 2) return null

  const change = (next: PosterSelection, focus: string, message: string) => {
    refocus.current = focus
    setAnnounce(message)
    onChange(next)
  }
  const name = (index: number) => `Flyer ${index + 1}`

  return (
    <fieldset>
      <legend>Posters</legend>
      <p className="recap-export-hint recap-poster-summary">
        {hung.length} of {pool.length} {pool.length === 1 ? 'flyer' : 'flyers'} on this size{selection ? ', your choice' : ', chosen for you'}.
        {selection?.all && hung.length > cap ? ` Every flyer you kept is shown, so each one is smaller.` : ''}
      </p>
      <div className="recap-poster-actions">
        <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls="recap-poster-list" onClick={() => setOpen(!open)}>
          {open ? 'Done choosing' : 'Choose posters'}
        </Button>
        {pool.length > cap && (
          <Button type="button" variant="outline" size="sm" aria-pressed={!!selection?.all}
            onClick={() => { setAnnounce(selection?.all ? `Back to ${cap} flyers on this size.` : `Showing all ${pool.length - view.left.length} flyers.`); onChange(showAllPosters(view, !selection?.all)) }}>
            {selection?.all ? `Show only ${cap}` : `Show all ${pool.length}`}
          </Button>
        )}
        {selection && (
          <Button type="button" variant="ghost" size="sm" onClick={() => { setAnnounce('Back to the automatic choice.'); onChange(null) }}>
            <RotateCcw aria-hidden="true" />Reset
          </Button>
        )}
      </div>
      <p aria-live="polite" className="recap-poster-announce">{announce}</p>
      {open && (
        <ol ref={list} id="recap-poster-list" className="recap-poster-list" aria-label="Your flyers, highest priority first">
          {view.order.map((index, at) => {
            const left = view.left.includes(index)
            const place = hungAt.get(index)
            const flyer = pool[index]
            const state = left ? 'Left out' : place ? `On the wall, ${place}` : 'Not on this size'
            const detail = [flyer.shows > 1 ? `${flyer.shows} shows` : '1 show', flyer.year ? String(flyer.year) : null].filter(Boolean).join(' · ')
            const start = selection ?? view
            return (
              <li key={index} className="recap-poster-row" data-state={left ? 'left' : place ? 'hung' : 'spare'}>
                <Thumb flyer={flyer} />
                <span className="recap-poster-text">
                  <span className="recap-poster-name">{name(index)}</span>
                  <span className="recap-export-hint">{detail}</span>
                  <span className="recap-poster-state">{state}</span>
                </span>
                <span className="recap-poster-buttons">
                  <Button type="button" variant="outline" size="icon-sm" data-poster={`${index}:up`} disabled={at === 0}
                    aria-label={`Move ${name(index)} earlier`} title="Move earlier"
                    onClick={() => change(movePoster(start, index, -1), `${index}:up`, `${name(index)} moved earlier.`)}>
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="outline" size="icon-sm" data-poster={`${index}:down`} disabled={at === view.order.length - 1}
                    aria-label={`Move ${name(index)} later`} title="Move later"
                    onClick={() => change(movePoster(start, index, 1), `${index}:down`, `${name(index)} moved later.`)}>
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="outline" size="icon-sm" data-poster={`${index}:toggle`}
                    disabled={!left && view.order.length - view.left.length <= 1}
                    aria-label={left ? `Bring ${name(index)} back` : `Leave ${name(index)} out`} title={left ? 'Bring back' : 'Leave out'}
                    onClick={() => change(togglePoster(start, index), `${index}:toggle`, left ? `${name(index)} brought back.` : `${name(index)} left out.`)}>
                    {left ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                  </Button>
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </fieldset>
  )
}
