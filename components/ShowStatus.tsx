import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
