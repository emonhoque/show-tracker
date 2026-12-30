'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { Check, ListChecks, ShoppingBag } from 'lucide-react'
import { AttendanceSheetDialog, setsOf, type AttendanceRequest } from '@/components/ArtistsSeen'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { SetOfTheNight } from '@/components/SetOfTheNight'
import { TicketPriceQuestion } from '@/components/TicketPriceQuestion'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import type { ReviewPrompt } from '@/lib/attendance-review/trigger'
import type { AttendanceSheet } from '@/lib/attendance-selection'
import { formatFullDate } from '@/lib/dashboard/format'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { useSetOfTheNight } from '@/lib/hooks/use-set-of-the-night'
import { showDay } from '@/lib/show-calendar'
import { readTicketPriceQuestion, type TicketPriceQuestion as PriceQuestion } from '@/lib/ticket-price'
import type { Show, ShowArtist } from '@/lib/types'
import '@/app/shows/shows.css'
import './show-review.css'

const loadMerch = () => import('@/components/AddMerchModal').then((module) => module.AddMerchModal)
const AddMerchModal = dynamic(loadMerch, { ssr: false })

/** What the review reads once when it opens. A part that could not be read is null and its question is left out: the show's page has them all. */
interface Extras { lineup: ShowArtist[]; revision?: number; price: PriceQuestion | null; merch: number | null }

/**
 * The review after a show (FT-0074, DEC-1053): one sheet with what the member may still want to add, each answered with what the application already
 * has for it: Artists Seen, Set of the Night, the price of a ticket that is not recorded, merch. A question stands here only when there is something to
 * answer and its feature is on and shown. Nothing is required, and each answer is saved when it is given, so Done only ends the review. Closing the
 * sheet leaves the review for later, unless something was saved in it.
 */
export function ShowReview({ show, askTicket, request, onClose, onDone }: {
  show: ReviewPrompt['shows'][number]
  /** False for a festival day while other days are still to be reviewed: a pass is asked for once. */
  askTicket: boolean
  request: AttendanceRequest
  onClose: () => void
  /** The review is over: finished, or the member was not there. Runs before `onClose`. */
  onDone: () => void
}) {
  const nights = useAvailable('set_of_the_night'), spending = useFeature('spending'), merch = useFeature('merch')
  const [sheet, setSheet] = useState<AttendanceSheet | 'failed' | null>(null)
  const [extras, setExtras] = useState<Extras | null>(null)
  const [reads, setReads] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(0)
  const [priced, setPriced] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const unsavedPrice = useRef<(() => Promise<boolean>) | null>(null)
  /** Something was saved here, so closing the sheet ends the review as Done does. */
  const answered = useRef(false)
  const merchOpened = useOnceOpen(adding)
  const { id } = show
  const name = show.title || 'the show'

  useEffect(() => {
    const page = new AbortController()
    request(`/api/shows/${id}/attendance`, { cache: 'no-store', signal: page.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        const next = await response.json() as AttendanceSheet
        if (!page.signal.aborted) setSheet(next)
      })
      .catch(() => { if (!page.signal.aborted) setSheet('failed') })
    return () => page.abort()
  }, [id, request, reads])

  // What the sheet needs is decided when it opens: a feature switched elsewhere meanwhile takes its question away, and nothing is read again.
  const [wanted] = useState({ lineup: nights || merch, price: askTicket && spending, merch })
  useEffect(() => {
    const page = new AbortController()
    const read = async <T,>(url: string): Promise<T | null> => {
      try {
        const response = await request(url, { cache: 'no-store', signal: page.signal })
        return response.ok ? await response.json() as T : null
      } catch {
        return null
      }
    }
    if (wanted.merch) void loadMerch().catch(() => {})
    void Promise.all([
      wanted.lineup ? read<Show>(`/api/shows/${id}`) : null,
      wanted.price ? readTicketPriceQuestion(id, request) : null,
      wanted.merch ? read<{ pagination: { total: number } }>(`/api/merch?show_id=${id}&limit=1`) : null,
    ]).then(([shown, price, items]) => {
      if (!page.signal.aborted) setExtras({ lineup: shown?.show_artists ?? [], revision: shown?.lineup_revision, price, merch: items?.pagination?.total ?? null })
    })
    return () => page.abort()
  }, [id, request, wanted])

  const read = sheet && sheet !== 'failed' ? sheet : null
  const sets = useMemo(() => (read ? setsOf(read) : []), [read])
  const seen = sets.filter((set) => set.selected)
  const planned = sets.filter((set) => set.planned).length

  const lineup = extras?.lineup ?? []
  const board = useSetOfTheNight({ showId: id, enabled: nights && lineup.length > 0 && sheet !== null, lineupRevision: extras?.revision, refresh: seen.map((set) => set.key).join(), request })
  const { update } = board
  const night = { ...board, update: useCallback((next: Parameters<typeof update>[0]) => { answered.current = true; update(next) }, [update]) }
  // A pick made before the review was opened is not asked for again; one made here stays, to be changed or taken away.
  const [picked, setPicked] = useState<boolean | null>(null)
  if (picked === null && board.board) setPicked(board.board.mine !== null)

  const loading = sheet === null || extras === null || (nights && lineup.length > 0 && !board.board && !board.failed)
  const headliner = lineup.find((artist) => artist.position === 'Headliner') ?? lineup[0]
  const items = (extras?.merch ?? 0) + added

  const record = () => request(`/api/shows/${id}/attendance/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'confirmed' }) })

  const close = () => {
    if (busy) return
    if (answered.current) {
      // Should this one not arrive, the card is there again next time and nothing that was saved is lost.
      void record().catch(() => {})
      onDone()
    }
    onClose()
  }

  const finish = async () => {
    setBusy(true)
    setError('')
    try {
      // An amount that was typed but not saved is meant to count; one that cannot be saved says why, in its own place.
      if (unsavedPrice.current && !(await unsavedPrice.current())) return
      if (!(await record()).ok) throw new Error('review failed')
      onDone()
      onClose()
    } catch {
      setError('That could not be saved. Try again, or close this and come back later.')
    } finally {
      setBusy(false)
    }
  }

  /** The member's own Going answer is removed, the same as from the show's page. */
  const notThere = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await request('/api/rsvp/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show_id: id }) })
      if (!response.ok) throw new Error('remove failed')
      onDone()
      onClose()
    } catch {
      setError('Your answer could not be changed. Try again.')
    } finally {
      setLeaving(false)
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(next) => { if (!next) close() }}>
        <DialogContent size="form" busy={busy} className="show-review">
          <DialogHeader>
            <DialogTitle>How was {name}?</DialogTitle>
            <DialogDescription>{formatFullDate(showDay(show.date_time, show.venue_time_zone))}. Everything here is optional.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {loading ? (
              <div className="show-review-loading" role="status" aria-label="Loading your review">
                {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-14 w-full" />)}
              </div>
            ) : (
              <div className="show-review-parts">
                {sheet === 'failed' && (
                  <Row icon={<ListChecks />} title="Sets you saw" note="These could not be loaded.">
                    <Button type="button" variant="outline" size="sm" onClick={() => { setSheet(null); setReads((count) => count + 1) }}>Try again</Button>
                  </Row>
                )}
                {read?.eligible && sets.length > 0 && (
                  <Row icon={<ListChecks />} title="Sets you saw" note={seenNote(seen.length, sets.length, planned)}>
                    <Button type="button" variant="outline" size="sm" aria-label="Change the sets you saw" onClick={() => setChoosing(true)}>Change</Button>
                  </Row>
                )}
                {nights && picked === false && <SetOfTheNight showId={id} lineup={lineup} night={night} request={request} />}
                {spending && extras.price && (priced
                  ? <p className="show-review-saved" role="status"><Check aria-hidden="true" />Your ticket is recorded.</p>
                  : <TicketPriceQuestion question={extras.price} request={request} unsavedRef={unsavedPrice} onClose={() => {}} onSaved={() => { answered.current = true; setPriced(true) }} />)}
                {merch && extras.merch !== null && (
                  <Row icon={<ShoppingBag />} title={items === 0 ? 'Did you buy any merch?' : 'Merch from this show'} note={items === 0 ? 'Add it to your collection.' : items === 1 ? '1 item in your collection.' : `${items} items in your collection.`}>
                    <Button type="button" variant="outline" size="sm" aria-label={items === 0 ? 'Add merch from this show' : 'Add more merch from this show'} onClick={() => setAdding(true)}>{items === 0 ? 'Add merch' : 'Add more'}</Button>
                  </Row>
                )}
              </div>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
          </DialogBody>
          <DialogFooter>
            <div className="show-review-foot">
              <Button type="button" variant="link" className="px-0" disabled={busy || (read !== null && !read.eligible)} onClick={() => setLeaving(true)}>I wasn’t there</Button>
              <Button type="button" loading={busy && !leaving} disabled={busy} onClick={() => void finish()}>Done</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {choosing && (
        <AttendanceSheetDialog showId={id} request={request} quickChoices onClose={() => setChoosing(false)}
          onSaved={() => { answered.current = true; setReads((count) => count + 1) }} />
      )}
      {merchOpened && (
        <FinancialPrivacyProvider>
          <AddMerchModal open={adding} onOpenChange={setAdding} onItemAdded={() => { answered.current = true; setAdded((count) => count + 1) }}
            prefillShowId={id} prefillShowTitle={show.title ?? undefined} prefillArtist={headliner?.artist || undefined} prefillArtistSpotifyId={headliner?.spotify_id || undefined} />
        </FinancialPrivacyProvider>
      )}
      <ConfirmDialog
        open={leaving}
        onOpenChange={(next) => { if (!next && !busy) setLeaving(false) }}
        title="Remove this show from what you attended?"
        description="Your Going RSVP is removed, so this show stops counting as attended. Badges you already earned are kept."
        confirmLabel="I wasn’t there"
        loadingLabel="Updating…"
        cancelLabel="Keep it"
        loading={busy}
        onConfirm={() => void notThere()}
      />
    </>
  )
}

/** One question with the button that opens its editor. */
function Row({ icon, title, note, children }: { icon: ReactNode; title: string; note: string; children: ReactNode }) {
  return (
    <div className="show-review-row">
      <span className="show-review-icon" aria-hidden="true">{icon}</span>
      <div className="show-review-text">
        <h3>{title}</h3>
        <p>{note}</p>
      </div>
      {children}
    </div>
  )
}

/** "All 6 count. Change it if you missed some.", or what the member chose. Sets they planned on the day are named while all of them still count. */
function seenNote(seen: number, total: number, planned: number): string {
  if (seen < total) return seen === 0 ? 'None. The show still counts.' : `${seen} of ${total}.`
  const all = total === 1 ? '1 set counts.' : `All ${total} count.`
  return planned > 0 && planned < total ? `${all} You planned ${planned}.` : `${all} Change it if you missed ${total === 1 ? 'it' : 'some'}.`
}
