'use client'

import { useEffect, useRef, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { ShowReviewDialog, type AttendanceRequest, type ReviewOutcome } from '@/components/ArtistsSeen'
import { useFeature } from '@/components/features/FeatureVisibility'
import { Button } from '@/components/ui/button'
import { festivalDayNames } from '@/lib/attendance-review/day-names'
import type { ReviewPrompt } from '@/lib/attendance-review/trigger'
import { formatFullDate, formatWeekday } from '@/lib/dashboard/format'
import { showDay } from '@/lib/show-calendar'
import { TicketPriceDialog, ticketQuestion, type TicketQuestion } from '@/components/home/TicketPrice'
import './review-card.css'

const overNetwork: AttendanceRequest = (url, init) => fetch(url, init)

/**
 * The optional post-show review on Home (V2.1 Task 6, FT-0074): one calm line above the next show, for a show the member went to and that is over,
 * which opens "Which sets did you see?". It is never required and says nothing about badges or counts. "Not now" and a
 * finished review both stop the prompt for good (attendance_reviews); closing the dialog does not. A festival edition lists
 * its days, with its name once, in the heading. Only the oldest prompt shows at once. A finished review leads, once, to the question what the
 * ticket cost (TicketPrice.tsx), for a member who shows Spending and has no ticket recorded.
 */
export function ReviewCard({ prompts, request = overNetwork }: { prompts: ReviewPrompt[]; request?: AttendanceRequest }) {
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  // With the show, what the question about its ticket will be: found out while the review is open, so that it follows without a wait.
  const [reviewing, setReviewing] = useState<{ id: string; ticket: Promise<TicketQuestion | null> | null } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refocus = useRef(false)
  const spending = useFeature('spending')
  const [ticket, setTicket] = useState<TicketQuestion | null>(null)

  // After a review finished in the dialog, focus goes back to the page once the dialog has closed: while it is open it traps focus,
  // and the button that opened it is gone with the show.
  useEffect(() => {
    if (reviewing !== null || ticket !== null || !refocus.current) return
    refocus.current = false
    const timer = setTimeout(() => document.getElementById('main-content')?.focus({ preventScroll: true }), 50)
    return () => clearTimeout(timer)
  }, [reviewing, ticket])

  const prompt = prompts.map((candidate) => ({ ...candidate, shows: candidate.shows.filter((show) => !done.has(show.id)) })).find((candidate) => candidate.shows.length > 0)
  const question = ticket && <TicketPriceDialog question={ticket} request={request} onClose={() => setTicket(null)} />
  if (!prompt) return question

  const settled = (ids: string[]) => {
    setDone((current) => {
      const next = new Set(current)
      for (const id of ids) next.add(id)
      return next
    })
    // The card may disappear under the pointer or focus: hand focus back to the page (after the dialog, if one is open).
    if (reviewing !== null) refocus.current = true
    else document.getElementById('main-content')?.focus({ preventScroll: true })
  }

  const hideAll = async () => {
    setBusy(true)
    setError('')
    try {
      for (const show of prompt.shows) {
        const response = await request(`/api/shows/${show.id}/attendance/review`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'dismissed' }),
        })
        if (!response.ok) throw new Error('dismiss failed')
      }
      settled(prompt.shows.map((show) => show.id))
    } catch {
      setError('That could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const several = prompt.shows.length > 1
  const [first] = prompt.shows
  // Read from every day the prompt came with, so the names stay as they are while its days are reviewed one after another.
  const days = prompt.festival ? prompts.find((candidate) => candidate.dedupeKey === prompt.dedupeKey)!.shows : []
  const names = festivalDayNames(days.map((show) => show.title))
  const title = prompt.festival ? `How was ${names?.festival ?? 'the festival'}?` : `How was ${first.title || 'the show'}?`
  const open = (id: string) => {
    // A festival is one ticket: asked after its last day is reviewed, for the whole edition.
    const question = spending && !several ? ticketQuestion(request, {
      name: names?.festival ?? (first.title || 'Your show'), showIds: (prompt.festival ? days : [first]).map((show) => show.id), festivalId: prompt.festival ? first.festivalId : null,
    }) : null
    setReviewing({ id, ticket: question })
  }
  const finished = (outcome: ReviewOutcome) => {
    if (!reviewing) return
    settled([reviewing.id])
    if (outcome === 'confirmed') void reviewing.ticket?.then(setTicket)
  }
  const reviewButton = (show: ReviewPrompt['shows'][number]) => (
    <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Review ${show.title || 'your show'}, ${formatFullDate(showDay(show.date_time, show.venue_time_zone))}`} onClick={() => open(show.id)}>Review</Button>
  )
  return (
    <>
    <div className="review-card" data-days={several ? '' : undefined} role="region" aria-labelledby="review-card-title" data-testid="review-card">
      <ClipboardCheck aria-hidden="true" className="review-card-icon" />
      <div className="review-card-head">
        <h2 id="review-card-title" className="review-card-title">{title}</h2>
        <p className="review-card-note">Tell us which sets you saw, if you like.</p>
      </div>
      <div className="review-card-actions">
        {!several && reviewButton(first)}
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void hideAll()}>
          {busy ? 'Hiding…' : 'Not now'}
        </Button>
      </div>
      {several && <ul className="review-card-items">
        {prompt.shows.map((show) => {
          const name = names ? names.days[days.findIndex((day) => day.id === show.id)] : show.title || 'Your show'
          const date = formatWeekday(showDay(show.date_time, show.venue_time_zone))
          return (
            <li key={show.id} className="review-card-item">
              <span className="review-card-show">
                <span className="review-card-name">{name || date}</span>
                {name && <span className="review-card-date">{date}</span>}
              </span>
              {reviewButton(show)}
            </li>
          )
        })}
      </ul>}
      {error && <p role="alert" className="review-card-error">{error}</p>}
      {reviewing && (
        <ShowReviewDialog
          showId={reviewing.id}
          request={request}
          onClose={() => setReviewing(null)}
          onDone={finished}
        />
      )}
    </div>
    {question}
    </>
  )
}
