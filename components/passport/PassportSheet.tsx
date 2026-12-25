'use client'

import { useCallback, useRef, type PointerEvent } from 'react'
import Link from '@/components/PressLink'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { longDate, type BookStamp, type PassportBook } from '@/lib/passport-book'
import { showPath } from '@/lib/show-share'

export type SheetContent =
  | { kind: 'venue'; stamp: BookStamp; picture: string | null; outline: SVGElement | null }
  | { kind: 'contents'; here: number[] }

interface Props {
  open: boolean
  /** Kept while the sheet leaves, so it does not empty on its way out. */
  content: SheetContent | null
  contents: PassportBook['contents']
  /** The unused page at the end; it belongs to no entry. */
  lastPage: number
  onClose: () => void
  onPage: (page: number) => void
  /** A show is being opened from the sheet. */
  onShow: () => void
}

/** From the bottom on phones, where a pull down closes it; from the side on a computer. Radix keeps the focus in it and gives it back. */
export function PassportSheet({ open, content, contents, lastPage, onClose, onPage, onShow }: Props) {
  const title = useRef<HTMLHeadingElement>(null)
  const pull = useRef<{ id: number; y: number; at: number; by: number; sheet: HTMLElement } | null>(null)

  const start = (event: PointerEvent<HTMLElement>) => {
    const sheet = event.currentTarget.closest<HTMLElement>('.pb-sheet')
    if (!sheet || event.button || window.matchMedia('(min-width: 900px)').matches) return
    pull.current = { id: event.pointerId, y: event.clientY, at: event.timeStamp, by: 0, sheet }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const now = pull.current
    if (!now || event.pointerId !== now.id) return
    now.by = Math.max(0, event.clientY - now.y)
    now.sheet.style.transition = 'none'
    now.sheet.style.translate = `0 ${now.by}px`
  }
  const release = (event: PointerEvent<HTMLElement>) => {
    const now = pull.current
    if (!now || event.pointerId !== now.id) return
    pull.current = null
    now.sheet.style.transition = ''
    if (event.type === 'pointerup' && (now.by > 90 || (now.by > 24 && now.by / Math.max(1, event.timeStamp - now.at) > 0.5))) onClose()
    else now.sheet.style.translate = ''
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="pb-sheet" aria-describedby={undefined} onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus({ preventScroll: true }) }}>
        <div className="pb-grab" onPointerDown={start} onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
          {content?.kind === 'venue' && <Swatch content={content} />}
          <DialogTitle ref={title} tabIndex={-1} className="pb-sheet-title">
            {content?.kind === 'venue' ? <>{content.stamp.name}<small>{content.stamp.place}</small></> : 'Contents'}
          </DialogTitle>
        </div>
        <div className="pb-sheet-body">
          {content?.kind === 'venue' && <Venue stamp={content.stamp} onShow={onShow} />}
          {content?.kind === 'contents' && (
            <ol className="pb-contents">
              {contents.map((entry, i) => {
                const until = contents[i + 1]?.page ?? lastPage
                const here = content.here.some((page) => page >= entry.page && page < until)
                return (
                  <li key={entry.page}>
                    <button type="button" aria-current={here ? 'page' : undefined} onClick={() => onPage(entry.page)}>
                      <span>{entry.label}</span><span>{entry.detail}</span><span><span className="sr-only">Page </span>{entry.page}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Swatch({ content }: { content: Extract<SheetContent, { kind: 'venue' }> }) {
  const { outline, picture } = content
  const mount = useCallback((box: HTMLDivElement | null) => { if (box && outline) box.replaceChildren(outline) }, [outline])
  if (outline) return <div ref={mount} className="pb-swatch" aria-hidden="true" />
  return (
    <div className="pb-swatch" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a stamp drawn on this page, held in memory */}
      {picture && <img src={picture} alt="" draggable={false} />}
    </div>
  )
}

function Venue({ stamp, onShow }: { stamp: BookStamp; onShow: () => void }) {
  const { shows, planned } = stamp
  return (
    <>
      {planned ? <p>Not visited yet. The stamp goes here after the show.</p> : (
        <dl className="pb-facts">
          <div><dt>First visit</dt><dd>{longDate(shows[0].printed)}</dd></div>
          <div><dt>Latest visit</dt><dd>{longDate(shows[shows.length - 1].printed)}</dd></div>
          <div><dt>Visits</dt><dd>{shows.length}</dd></div>
        </dl>
      )}
      <h3>{planned ? 'Upcoming' : shows.length === 1 ? 'Show here' : 'Shows here'}</h3>
      <ul className="pb-shows">
        {(planned ? shows : [...shows].reverse()).map((show) => (
          <li key={show.id}><Link href={showPath(show)} prefetch={false} onClick={onShow}><span>{show.title}</span><span>{longDate(show.printed)}</span></Link></li>
        ))}
      </ul>
    </>
  )
}
