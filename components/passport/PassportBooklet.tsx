'use client'

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AlignLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { Booklet, type BookletPlace } from '@/components/passport/engine'
import { readSeen, type SeenRecord } from '@/lib/passport-seen'
import { passportMono, signatureHand } from '@/components/passport/fonts'
import { stampSans, stampSlab } from '@/components/passport/stamp-fonts'
import { PassportCover } from '@/components/passport/PassportCover'
import { BookletShape } from '@/components/passport/PassportLoading'
import { PassportSheet, type SheetContent } from '@/components/passport/PassportSheet'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Passport } from '@/lib/passport'
import { buildBook, type PassportHolder, type PlannedVenue } from '@/lib/passport-book'

const FONTS = { sans: stampSans.style.fontFamily, slab: stampSlab.style.fontFamily }
/** The stamps are drawn with the fonts there are after this long; those not here yet are then the system's. */
const FONT_WAIT = 1500

/** Where the booklet was open when a show was opened from it, so that Back returns to that page. In memory only. */
let left: { accountId: string; page: number } | null = null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const lettering = () => Promise.race([
  Promise.allSettled([FONTS.sans, FONTS.slab].map((family) => document.fonts.load(`700 20px ${family}`, 'AŁ')).concat([passportMono, signatureHand].map(({ style }) => document.fonts.load(`400 20px ${style.fontFamily}`)))),
  sleep(FONT_WAIT),
])

const CLOSED: BookletPlace = { closed: true, pages: [], atStart: true, atEnd: false }

/**
 * The Passport as a booklet. The pages are drawn and turned by a small engine (engine.ts) that owns the inside of the stage; React owns the
 * buttons under it, the announcements and the sheet.
 */
export function PassportBooklet({ accountId, passport, planned, holder, openAt }: {
  accountId: string; passport: Passport; planned: PlannedVenue[]; holder: PassportHolder; openAt: RefObject<number | null>
}) {
  const book = useMemo(() => buildBook(passport, planned), [passport, planned])
  const stage = useRef<HTMLDivElement>(null)
  const booklet = useRef<Booklet | null>(null)
  const [place, setPlace] = useState<BookletPlace>(CLOSED)
  const [said, setSaid] = useState('')
  const [ready, setReady] = useState(false)
  // Coming back to an open page is a moment's wait with nothing on the cover: it is not where the member was.
  const [returning] = useState(() => left?.accountId === accountId)
  const [sheet, setSheet] = useState<{ open: boolean; content: SheetContent | null }>({ open: false, content: null })
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let gone = false
    let engine: Booklet | null = null
    const back = left?.accountId === accountId ? left.page : null
    const forget = setTimeout(() => { left = null }, 0)
    const letters = lettering(), startPage = openAt.current ?? back
    const open = (record: SeenRecord) => {
      if (gone || !stage.current) return
      engine = booklet.current = new Booklet({
        stage: stage.current, accountId, record, book, passport, holder, fonts: FONTS, lettering: letters, startPage,
        onPlace: (next) => { openAt.current = next.pages[0] ?? null; setPlace(next) },
        onSay: setSaid,
        onStamp: (stamp) => setSheet({ open: true, content: { kind: 'venue', stamp, picture: engine?.picture(stamp) ?? null, outline: stamp.planned && engine ? engine.outline(stamp) : null } }),
      })
      setReady(true)
    }
    // The record of what has been pressed decides what the pages hold, so it is here first. A closed booklet's letters are here
    // before a page is turned; an open one shows its stamps first thing, so it waits for them too.
    void Promise.all([readSeen(accountId), startPage === null ? null : letters]).then(([record]) => open(record))
    return () => {
      gone = true
      clearTimeout(forget)
      clearTimeout(later.current)
      engine?.destroy()
      booklet.current = null
    }
  }, [accountId, book, passport, holder, openAt])

  const last = book.pages.length - 1
  // After a refresh the booklet may be shorter than the page it was open at, until the engine has laid it out again.
  const shown = place.pages.filter((page) => page <= last)
  const names = [...new Set(shown.map((page) => book.pages[page].label))].join(', ')
  const numbers = shown.length ? `${shown.join('–')} of ${last}` : ''
  const turnTo = (page: number) => {
    setSheet((now) => ({ ...now, open: false }))
    // The sheet leaves first: a page never turns behind it.
    later.current = setTimeout(() => booklet.current?.openPage(page), 260)
  }

  return (
    <section aria-label="Booklet" className={cn('pb-booklet', stampSans.variable, stampSlab.variable, passportMono.variable, signatureHand.variable)}>
      <div className="pb-table">
        <div ref={stage} className="pb-stage" data-zoom="" role="group" aria-label="Concert Passport, arrow keys turn pages" tabIndex={-1} />
        {!ready && (returning ? <BookletShape /> : <PassportCover name={holder.name} />)}
      </div>
      <nav className="pb-nav" aria-label="Passport pages">
        <Button type="button" variant="outline" aria-disabled={place.atStart} onClick={() => booklet.current?.previous()}><ChevronLeft aria-hidden="true" />Previous</Button>
        <Button type="button" variant="ghost" className="pb-where" onClick={() => setSheet({ open: true, content: { kind: 'contents', here: shown } })}
          aria-label={place.closed ? 'Contents' : `Contents. ${names}, page ${shown.join(' and ')} of ${last}`}>
          <AlignLeft aria-hidden="true" /><span>{place.closed ? 'Contents' : names}</span>{numbers && <small>{numbers}</small>}
        </Button>
        <Button type="button" variant="outline" aria-disabled={place.atEnd} onClick={() => booklet.current?.next()}>Next<ChevronRight aria-hidden="true" /></Button>
      </nav>
      <p className="sr-only" aria-live="polite">{said}</p>
      <PassportSheet open={sheet.open} content={sheet.content} contents={book.contents} lastPage={last} onClose={() => setSheet((now) => ({ ...now, open: false }))} onPage={turnTo}
        onShow={() => { left = openAt.current === null ? null : { accountId, page: openAt.current } }} />
    </section>
  )
}
