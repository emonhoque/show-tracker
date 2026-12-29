import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ActionButton } from '@/components/ui/button'
import { hasShowStarted } from '@/lib/attendance'
import { STATUS_LABELS, statusLabel, statusSentence } from '@/lib/show-lifecycle-text'
import type { Show } from '@/lib/types'

type StatusShow = Pick<Show, 'date_time' | 'lifecycle_status' | 'rescheduled_from' | 'venue_time_zone'>

/** "Postponed", "Cancelled" or, on a show still to come, "New date". Nothing for every other show (FT-0293). */
export function ShowStatusBadge({ show, className }: { show: StatusShow; className?: string }) {
  const label = statusLabel(show, !hasShowStarted(show.date_time))
  if (!label) return null
  return <Badge variant={show.lifecycle_status === 'cancelled' ? 'danger' : show.lifecycle_status === 'postponed' ? 'warning' : 'info'} className={className}>{label}</Badge>
}

/** The same in a sentence, on the show's own page and on the day-of pages. */
export function ShowStatusNotice({ show, className }: { show: StatusShow; className?: string }) {
  const sentence = statusSentence(show)
  if (!show.lifecycle_status || !sentence) return null
  return <Alert tone="warning" className={className}><strong>{STATUS_LABELS[show.lifecycle_status]}.</strong> {sentence}</Alert>
}

/**
 * On the page of a show that was moved to another day, for a member who had said Going or Maybe: whether that still holds. The answer stays as it
 * is whatever they do; one press here, or any answer with the buttons above, settles it, and it is asked nowhere else.
 */
export function ReconfirmAnswer({ status, loading, onConfirm }: { status: 'going' | 'maybe'; loading: boolean; onConfirm: () => void }) {
  const going = status === 'going'
  return (
    <div role="group" aria-label="Your answer for the new date" className="show-ticket-question" data-slot="reconfirm">
      <p className="show-ticket-question-label">{going ? 'Are you still going on the new date?' : 'Is it still Maybe on the new date?'}</p>
      <div className="show-ticket-question-actions">
        <ActionButton type="button" aria-disabled={loading || undefined} onClick={() => { if (!loading) onConfirm() }}>{going ? 'Yes, still going' : 'Yes, still maybe'}</ActionButton>
      </div>
      <p className="show-rsvp-closed">Your answer is kept. To change it, choose another one above.</p>
    </div>
  )
}
