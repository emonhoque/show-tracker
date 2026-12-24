'use client'

import { useState } from 'react'
import { ActionButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field } from '@/components/ui/form'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { failureText } from '@/lib/failure-text'
import { showPlace } from '@/lib/place-label'
import { Show } from '@/lib/types'
import {
  showToCalendarEvent,
  generateGoogleCalendarUrl,
  serializeCalendar,
  downloadICSFile,
  validateShowForCalendar,
  getDefaultDuration,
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
  const [duration, setDuration] = useState(getDefaultDuration(show))
  const [isExporting, setIsExporting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  const handleExport = async (type: 'google' | 'ics') => {
    setIsExporting(true)
    setValidationError(null)

    try {
      const validation = validateShowForCalendar(show)
      if (!validation.isValid) {
        setValidationError(validation.errors.join(', '))
        return
      }

      const event = showToCalendarEvent(show, duration)

      if (type === 'google') {
        const url = generateGoogleCalendarUrl(event)
        window.open(url, '_blank')
      } else {
        // The file comes from the server so it carries the venue's time zone when one is set; this device builds it only if that fails.
        const served = await fetch(`/api/calendar/export/${show.id}?duration=${duration}`).then((response) => (response.ok ? response.text() : null)).catch(() => null)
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
            <NativeSelect value={duration.toString()} onChange={(e) => setDuration(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6].map((hours) => (
                <option key={hours} value={hours}>{hours} hour{hours !== 1 ? 's' : ''}</option>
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
