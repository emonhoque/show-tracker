'use client'

import { useState } from 'react'
import { ActionButton } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field } from '@/components/ui/form'
import { Alert } from '@/components/ui/alert'
import { Show } from '@/lib/types'
import { 
  showToCalendarEvent, 
  generateGoogleCalendarUrl, 
  generateICSContent, 
  downloadICSFile, 
  isMobileDevice, 
  validateShowForCalendar,
  getDefaultDuration,
  CalendarExportOptions 
} from '@/lib/calendar'
import { Calendar, Download, ExternalLink, MapPin } from 'lucide-react'
import { useToast } from '@/components/ui/toast'

interface ExportToCalendarProps {
  show: Show
  variant?: 'button' | 'card'
}

export function ExportToCalendar({ show, variant = 'button' }: ExportToCalendarProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [duration, setDuration] = useState(getDefaultDuration(show))
  const [isExporting, setIsExporting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const { showToast } = useToast()

  const isMobile = isMobileDevice()

  const handleExport = async (type: 'google' | 'ics') => {
    setIsExporting(true)
    setValidationError(null)

    try {
      // Validate show data
      const validation = validateShowForCalendar(show)
      if (!validation.isValid) {
        const errorMessage = validation.errors.join(', ')
        setValidationError(errorMessage)
        showToast({
          title: 'Export Failed',
          description: `Cannot export: ${errorMessage}`,
          type: 'error',
          duration: 5000
        })
        return
      }

      const options: CalendarExportOptions = {
        duration,
        timezone: 'America/New_York' // Boston timezone
      }

      const event = showToCalendarEvent(show, options)

      if (type === 'google') {
        const url = generateGoogleCalendarUrl(event)
        if (isMobile) {
          // On mobile, try to open in the app, fallback to browser
          window.open(url, '_blank')
        } else {
          // On desktop, open in new tab
          window.open(url, '_blank')
        }
      } else {
        // Generate and download ICS file
        const icsContent = generateICSContent(event, `show-${show.id}`)
        const filename = `${show.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${show.date_time.split('T')[0]}.ics`
        downloadICSFile(icsContent, filename)
      }

      // Close dialog after successful export
      setIsOpen(false)
    } catch (error) {
      console.error('Export error:', error)
      const errorMessage = error instanceof Error ? error.message : 'Failed to export to calendar'
      setValidationError(errorMessage)
      showToast({
        title: 'Export Failed',
        description: errorMessage,
        type: 'error',
        duration: 5000
      })
    } finally {
      setIsExporting(false)
    }
  }

  // Quick export for mobile (single button) - removed unused function

  if (variant === 'card') {
    return (
      <Card className="w-full">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Calendar className="h-5 w-5" />
            Add to Calendar
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {validationError && (
            <Alert tone="danger">{validationError}</Alert>
          )}
          
          <div className="space-y-3">
            <ActionButton type="button"
              onClick={() => handleExport('google')}
              disabled={isExporting}
              className="w-full"
            >
              <ExternalLink aria-hidden="true" />
              Google Calendar
            </ActionButton>
            
            <ActionButton type="button"
              onClick={() => handleExport('ics')}
              disabled={isExporting}
              className="w-full"
            >
              <Download aria-hidden="true" />
              Download .ics File
            </ActionButton>
          </div>

          <Field label="Approximate duration">
              <NativeSelect value={duration.toString()} onChange={(e) => setDuration(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6].map(hours => (
                  <option key={hours} value={hours}>{hours} hour{hours !== 1 ? 's' : ''}</option>
                ))}
              </NativeSelect>
            </Field>

          <div className="text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-2">
              <MapPin className="h-3 w-3" />
              <span>{show.venue}, {show.city}</span>
            </div>
            <div className="text-xs">
              * Times are in Eastern Time (America/New_York)
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  // Default button variant
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <ActionButton type="button"
        >
          <Calendar aria-hidden="true" />
          Calendar
        </ActionButton>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Add to Calendar
          </DialogTitle>
        </DialogHeader>
        
        <div className="space-y-4">
          {validationError && (
            <Alert tone="danger">{validationError}</Alert>
          )}

          <div className="space-y-3">
            <ActionButton type="button"
              onClick={() => handleExport('google')}
              disabled={isExporting}
              className="w-full"
            >
              <ExternalLink aria-hidden="true" />
              Google Calendar
            </ActionButton>
            
            <ActionButton type="button"
              onClick={() => handleExport('ics')}
              disabled={isExporting}
              className="w-full"
            >
              <Download aria-hidden="true" />
              Download .ics File
            </ActionButton>
          </div>

          <Field label="Approximate duration">
              <NativeSelect value={duration.toString()} onChange={(e) => setDuration(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6].map(hours => (
                  <option key={hours} value={hours}>{hours} hour{hours !== 1 ? 's' : ''}</option>
                ))}
              </NativeSelect>
            </Field>

          <div className="text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-2">
              <MapPin className="h-3 w-3" />
              <span>{show.venue}, {show.city}</span>
            </div>
            <div className="text-xs">
              * Times are in Eastern Time (America/New_York)
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Quick export button for mobile
export function QuickExportButton({ show }: { show: Show }) {
  const [isExporting, setIsExporting] = useState(false)
  const isMobile = isMobileDevice()
  const { showToast } = useToast()

  const handleQuickExport = async () => {
    setIsExporting(true)
    try {
      const validation = validateShowForCalendar(show)
      if (!validation.isValid) {
        showToast({
          title: 'Export Failed',
          description: `Cannot export: ${validation.errors.join(', ')}`,
          type: 'error',
          duration: 5000
        })
        return
      }

      const event = showToCalendarEvent(show, { 
        duration: getDefaultDuration(show),
        timezone: 'America/New_York'
      })

      if (isMobile) {
        const url = generateGoogleCalendarUrl(event)
        window.open(url, '_blank')
      } else {
        const icsContent = generateICSContent(event, `show-${show.id}`)
        const filename = `${show.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${show.date_time.split('T')[0]}.ics`
        downloadICSFile(icsContent, filename)
      }
    } catch (error) {
      console.error('Export error:', error)
      showToast({
        title: 'Export Failed',
        description: 'Failed to export to calendar',
        type: 'error',
        duration: 5000
      })
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <ActionButton type="button"
      onClick={handleQuickExport}
      disabled={isExporting}
    >
      <Calendar aria-hidden="true" />
      {isMobile ? 'Add to Calendar' : 'Download .ics'}
    </ActionButton>
  )
}
