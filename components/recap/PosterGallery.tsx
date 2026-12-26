'use client'

// FT-0400 (and FT-0210): the member's own posters as a gallery. A tap hangs a poster on the wall or takes it off; two plain buttons under a
// poster change its place, so nothing depends on dragging. The wall takes the first posters that fit the size (or every one kept, when the
// member asks to show all). The picture beside the gallery is the wall itself.
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ArtworkFormatId } from '@/lib/artwork/formats'
import { WALL_CAP } from '@/lib/artwork/recap/flyers'
import type { WallFlyer } from '@/lib/artwork/recap/poster-wall'
import { hangPoster, included, movePoster, showAllPosters, startSelection, togglePoster, wallPositions, type PosterSelection } from '@/lib/artwork/recap/selection'
import { MONTH_NAMES } from '@/lib/recap-stats'
import { showDay } from '@/lib/show-calendar'

/** A show a poster belongs to. */
export interface PosterDetail { id: string; title: string; dateTime: string; zone?: string }

interface Props {
  pool: readonly WallFlyer[]
  /** The shows of each poster of the pool, oldest first. */
  details: readonly (readonly PosterDetail[])[]
  selection: PosterSelection | null
  format: ArtworkFormatId
  sizeLabel: string
  allTime: boolean
  /** The last change could not be kept with the account. */
  unsaved: boolean
  onChange: (next: PosterSelection | null) => void
  onDone: () => void
}

/** The poster inside its frame, whole and at its own ratio. */
function Art({ flyer }: { flyer: WallFlyer }) {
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
  return <canvas ref={ref} width={330} height={440} aria-hidden="true" />
}

const dayOf = (show: PosterDetail, withYear: boolean) => {
  const [year, month, day] = showDay(show.dateTime, show.zone).split('-')
  return `${MONTH_NAMES[Number(month) - 1].slice(0, 3)} ${Number(day)}${withYear ? `, ${year}` : ''}`
}

export function PosterGallery({ pool, details, selection, format, sizeLabel, allTime, unsaved, onChange, onDone }: Props) {
  const [announce, setAnnounce] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const refocus = useRef<string | null>(null)
  const cap = WALL_CAP[format]
  // Untouched, the gallery shows the automatic choice first; nothing is changed until the member does something.
  const view = selection ?? startSelection(pool, cap, allTime)
  const kept = included(view)
  const hung = wallPositions(pool, selection, format, allTime)
  const hungAt = new Map(hung.map((index, place) => [index, place + 1]))
  const waiting = kept.length - hung.length

  useEffect(() => title.current?.focus(), [])
  useEffect(() => {
    if (!refocus.current) return
    // The button of a move that reached the first or last place is disabled: focus goes to another button of the same poster.
    const target = list.current?.querySelector<HTMLButtonElement>(`[data-poster="${refocus.current}"]`)
    if (target && !target.disabled) target.focus()
    else list.current?.querySelector<HTMLButtonElement>(`[data-poster^="${refocus.current.split(':')[0]}:"]:not(:disabled)`)?.focus()
    refocus.current = null
  })

  const name = (index: number) => details[index]?.[0]?.title ?? `Poster ${index + 1}`
  const change = (next: PosterSelection, focus: string, message: string) => {
    refocus.current = focus
    setAnnounce(message)
    onChange(next)
  }
  const tap = (index: number) => {
    const focus = `${index}:tap`
    if (view.left.includes(index)) change(togglePoster(view, index), focus, `${name(index)} is back.`)
    else if (hungAt.has(index)) change(togglePoster(view, index), focus, `${name(index)} is left out.${waiting > 0 && !view.all ? ' The next poster takes its place.' : ''}`)
    else change(hangPoster(view, index, cap), focus, `${name(index)} is on the wall.`)
  }

  return (
    <section className="recap-gallery" aria-labelledby="recap-gallery-title">
      <div className="recap-gallery-head">
        <div className="recap-gallery-title">
          <h3 id="recap-gallery-title" ref={title} tabIndex={-1}>Choose posters</h3>
          <Button type="button" size="sm" onClick={onDone}>Done</Button>
        </div>
        <p className="recap-gallery-count">
          <b>{hung.length}</b> of {pool.length} on the {sizeLabel.toLowerCase()} wall
          {waiting > 0 && `, ${waiting} waiting`}{view.left.length > 0 && `, ${view.left.length} left out`}.{' '}
          {unsaved ? 'This could not be saved and holds for this picture only.' : selection ? 'Kept for this Recap.' : 'Chosen for you: tap a poster to change it.'}
        </p>
        {(pool.length > cap || selection) && (
          <div className="recap-gallery-actions">
            {pool.length > cap && (
              <Button type="button" variant="outline" size="sm" aria-pressed={!!selection?.all}
                onClick={() => { setAnnounce(view.all ? `Back to ${cap} posters.` : `Showing all ${kept.length} posters, each one smaller.`); onChange(showAllPosters(view, !view.all)) }}>
                {view.all ? `Show only ${cap}` : `Show all ${kept.length}`}
              </Button>
            )}
            {selection && (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setAnnounce('Back to the automatic choice.'); title.current?.focus(); onChange(null) }}>
                <RotateCcw aria-hidden="true" />Reset
              </Button>
            )}
          </div>
        )}
        <p aria-live="polite" className="sr-only">{announce}</p>
      </div>
      <ol ref={list} className="recap-gallery-list" aria-label="Your posters, first place first">
        {view.order.map((index) => {
          const flyer = pool[index]
          const left = view.left.includes(index)
          const place = hungAt.get(index)
          const at = kept.indexOf(index)
          const own = details[index] ?? []
          const detail = [own[0] ? dayOf(own[0], allTime) : null, flyer.shows > 1 ? `${flyer.shows} shows` : null].filter(Boolean).join(' · ')
          return (
            <li key={index} className="recap-gallery-item" data-state={left ? 'left' : place ? 'hung' : 'waiting'}>
              <button type="button" className="recap-gallery-poster" aria-pressed={Boolean(place)} data-poster={`${index}:tap`}
                disabled={!left && kept.length <= 1} onClick={() => tap(index)}>
                <span className="recap-gallery-art">
                  <Art flyer={flyer} />
                  {place && <span className="recap-gallery-mark" aria-hidden="true">{place}</span>}
                </span>
                <span className="recap-gallery-name">{name(index)}</span>
                <span className="recap-gallery-detail">
                  {detail}{place ? <span className="sr-only">, place {place}</span> : <>{detail && ' · '}{left ? 'Left out' : 'Waiting'}</>}
                </span>
              </button>
              {!left && (
                <span className="recap-gallery-move">
                  <Button type="button" variant="ghost" size="icon-sm" data-poster={`${index}:up`} disabled={at === 0}
                    aria-label={`Move ${name(index)} earlier`} title="Move earlier"
                    onClick={() => change(movePoster(view, index, -1), `${index}:up`, `${name(index)} moved to place ${at}.`)}>
                    <ArrowLeft aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" data-poster={`${index}:down`} disabled={at === kept.length - 1}
                    aria-label={`Move ${name(index)} later`} title="Move later"
                    onClick={() => change(movePoster(view, index, 1), `${index}:down`, `${name(index)} moved to place ${at + 2}.`)}>
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
