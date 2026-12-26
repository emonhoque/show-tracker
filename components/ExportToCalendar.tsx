'use client'

import { useEffect, useState } from 'react'
import { ActionButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field } from '@/components/ui/form'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { clockOf } from '@/lib/companion/schedule'
import { failureText } from '@/lib/failure-text'
import { showPlace } from '@/lib/place-label'
import { Show } from '@/lib/types'
import {
  showToCalendarEvent,
  generateGoogleCalendarUrl,
  serializeCalendar,
  downloadICSFile,
  validateShowForCalendar,
  calendarEnd,
  endAfterHours,
  CALENDAR_DEFAULT_HOURS,
} from '@/lib/calendar'
import { Calendar, Download, ExternalLink } from 'lucide-react'

interface ExportToCalendarProps {
  show: Show
  /** The icon alone (the show card's action bar). The name stays "Calendar" for assistive technology. */
  iconOnly?: boolean
}

export function ExportToCalendar({ show, iconOnly = false }: ExportToCalendarProps) {
  const [isOpen, setIsOpen] = useState(false)
  const mounted = useOnceOpen(isOpen)
  // The end the timetable gives, once the server has said it; null without a timetable, offline or when the question fails.
  const [publishedEnd, setPublishedEnd] = useState<string | null>(null)
  // Hours the member chose; null is the rule: the end of the timetable, else four hours.
  const [hours, setHours] = useState<number | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    const asked = new AbortController()
    fetch(`/api/calendar/export/${show.id}?format=end`, { signal: asked.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer: { ends_at: string; published: boolean } | null) => setPublishedEnd(answer?.published ? answer.ends_at : null))
      .catch(() => {})
    return () => asked.abort()
  }, [isOpen, show.id, show.date_time])

  const handleExport = async (type: 'google' | 'ics') => {
    setIsExporting(true)
    setValidationError(null)

    try {
      const validation = validateShowForCalendar(show)
      if (!validation.isValid) {
        setValidationError(validation.errors.join(', '))
        return
      }

      const end = hours !== null ? endAfterHours(show.date_time, hours) : publishedEnd ? new Date(publishedEnd) : calendarEnd(show.date_time)
      const event = showToCalendarEvent(show, end)

      if (type === 'google') {
        const url = generateGoogleCalendarUrl(event)
        window.open(url, '_blank')
      } else {
        // The file comes from the server so it carries the venue's time zone when one is set; this device builds it only if that fails.
        const served = await fetch(`/api/calendar/export/${show.id}${hours === null ? '' : `?duration=${hours}`}`).then((response) => (response.ok ? response.text() : null)).catch(() => null)
        const icsContent = served ?? serializeCalendar([event])
        const filename = `${show.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${show.date_time.split('T')[0]}.ics`
        downloadICSFile(icsContent, filename)
      }

      setIsOpen(false)
    } catch (error) {
      console.error('Export error:', error)
      setValidationError(failureText(error, 'Could not export to calendar'))
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <>
      <ActionButton type="button" data-calendar-trigger iconOnly={iconOnly} aria-label={iconOnly ? 'Calendar' : undefined} title="Add to calendar"
        aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setIsOpen(true)}>
        <Calendar aria-hidden="true" />
        {!iconOnly && <span className="show-action-label">Calendar</span>}
      </ActionButton>
      {mounted && <Dialog open={isOpen} onOpenChange={(next) => { if (!isExporting) setIsOpen(next) }}>
      <DialogContent size="form" busy={isExporting}>
        <DialogHeader>
          <DialogTitle>Add to calendar</DialogTitle>
          <DialogDescription>
            {show.title} · {show.venue}, {showPlace(show)}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <Field label="Approximate duration" description="Your calendar shows the time in its own time zone.">
            <NativeSelect value={hours ?? (publishedEnd ? 'timetable' : CALENDAR_DEFAULT_HOURS)}
              onChange={(e) => setHours(e.target.value === 'timetable' ? null : Number(e.target.value))}>
              {publishedEnd && <option value="timetable">Until {clockOf(publishedEnd, show.venue_time_zone)} (set times)</option>}
              {[1, 2, 3, 4, 5, 6].map((choice) => (
                <option key={choice} value={choice}>{choice} hour{choice !== 1 ? 's' : ''}</option>
              ))}
            </NativeSelect>
          </Field>

          <div className="grid gap-2">
            <ActionButton
              type="button"
              onClick={() => handleExport('google')}
              disabled={isExporting}
              className="w-full"
            >
              <ExternalLink aria-hidden="true" />
              Google Calendar
            </ActionButton>

            <ActionButton
              type="button"
              onClick={() => handleExport('ics')}
              disabled={isExporting}
              className="w-full"
            >
              <Download aria-hidden="true" />
              Download .ics file
            </ActionButton>
          </div>
        </DialogBody>

        {validationError && <DialogFooter error={validationError} />}
      </DialogContent>
      </Dialog>}
    </>
  )
}
