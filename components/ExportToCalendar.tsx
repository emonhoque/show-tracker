'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { ActionButton, Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field } from '@/components/ui/form'
import { useCalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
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
import './export-to-calendar.css'
import { Calendar, CalendarCheck, CalendarPlus, Download, ExternalLink } from 'lucide-react'

const CalendarSubscribeDialog = dynamic(() => import('@/components/CalendarSubscribe').then((module) => module.CalendarSubscribeDialog))

/** The show page's button. On a card the same dialog opens from the overflow menu (ShowActionsMenu, FT-0398). */
export function ExportToCalendar({ show }: { show: Show }) {
  const [open, setOpen] = useState(false)
  const mounted = useOnceOpen(open)
  return (
    <>
      <ActionButton type="button" title="Add to calendar" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Calendar aria-hidden="true" />
        <span className="show-action-label">Calendar</span>
      </ActionButton>
      {mounted && <AddToCalendarDialog show={show} open={open} onOpenChange={setOpen} />}
    </>
  )
}

/**
 * One show as a calendar entry. Beneath it, for a member without one, the subscription that saves doing this for every show: an offer,
 * never a step on the way, and only where subscriptions are switched on.
 */
export function AddToCalendarDialog({ show, open: isOpen, onOpenChange: setIsOpen }: { show: Show; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [subscribing, setSubscribing] = useState(false)
  const subscribed = useOnceOpen(subscribing)
  const subscription = useCalendarSubscription(isOpen)
  const status = subscription.state.kind === 'ready' && subscription.state.status.available ? subscription.state.status : null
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
      <Dialog open={isOpen} onOpenChange={(next) => { if (!isExporting) setIsOpen(next) }}>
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

          {status && (status.active
            ? <p className="cal-export-synced"><CalendarCheck aria-hidden="true" />Calendar sync is on: shows you mark Going get there by themselves.</p>
            : (
              <section className="cal-export-offer" aria-labelledby="cal-export-offer-title">
                <div>
                  <h3 id="cal-export-offer-title">Or let your calendar follow along</h3>
                  <p>Subscribe once, and every show you mark Going appears and stays up to date.</p>
                </div>
                <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setSubscribing(true)}><CalendarPlus aria-hidden="true" />Subscribe</Button>
              </section>
            ))}
        </DialogBody>

        {validationError && <DialogFooter error={validationError} />}
      </DialogContent>
      </Dialog>
      {subscribed && <CalendarSubscribeDialog subscription={subscription} open={subscribing}
        onOpenChange={(next) => {
          setSubscribing(next)
          // Subscribed now: this show needs no entry of its own any more.
          if (!next && status?.active) setIsOpen(false)
        }} />}
    </>
  )
}
