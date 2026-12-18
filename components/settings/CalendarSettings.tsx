'use client'

import { useEffect, useRef, useState } from 'react'
import { CalendarCheck, CalendarX2, Copy, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FieldError } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { calendarAppLinks } from '@/lib/calendar-subscription'

// Settings → Calendar (FT-0053). A member's personal calendar subscription: the Going shows in Apple, Google or Outlook
// Calendar, kept up to date by the calendar application itself. The link is a credential: it is made when the member turns
// the subscription on or replaces it, shown once, and held only in this component's state (never stored in the browser).
// The server keeps a digest, so it cannot show the link again. "Checked" means a calendar application really fetched the
// feed (the server records it at most every 30 minutes); it says nothing about when that application shows changes.

interface Status {
  available: boolean
  active: boolean
  last_fetched_at: string | null
  /** Present only in the response that issued it. */
  url?: string
}

type State = { kind: 'loading' } | { kind: 'unavailable'; message: string } | { kind: 'ready'; status: Status }

const endpoint = '/api/calendar/subscription'
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

async function request(method: 'GET' | 'POST' | 'DELETE', signal?: AbortSignal): Promise<Status> {
  const response = await fetch(endpoint, { method, cache: 'no-store', signal })
  const data = await response.json().catch(() => null)
  if (!response.ok || typeof data?.active !== 'boolean') {
    throw Object.assign(new Error(typeof data?.error === 'string' ? data.error : 'failed'), { demo: data?.demo === true, status: response.status })
  }
  return { available: data.available === true, active: data.active, last_fetched_at: data.last_fetched_at ?? null, url: typeof data.url === 'string' ? data.url : undefined }
}

export function CalendarSettings() {
  const { showToast } = useToast()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'replace' | 'turn-off' | null>(null)
  const linkField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    request('GET', controller.signal)
      .then((status) => setState({ kind: 'ready', status }))
      .catch((failure: Error & { demo?: boolean }) => {
        if (controller.signal.aborted) return
        setState({ kind: 'unavailable', message: failure.demo ? failure.message : 'Your calendar subscription could not be loaded. Try again later.' })
      })
    return () => controller.abort()
  }, [])

  const run = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const status = await request(method)
      setState({ kind: 'ready', status })
      setConfirm(null)
    } catch (failure) {
      setError(failure instanceof Error && failure.message !== 'failed' ? failure.message : 'Your calendar subscription could not be updated. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      showToast({ title: 'Link copied', description: 'Paste it into your calendar app. Keep it private.', type: 'success', duration: 3000 })
    } catch {
      linkField.current?.select()
      showToast({ title: 'Press Ctrl+C or long-press to copy', description: 'The link is selected.', type: 'info', duration: 4000 })
    }
  }

  // The link was just issued: put the keyboard and screen reader on it so it can be copied at once.
  const issuedUrl = state.kind === 'ready' ? state.status.url : undefined
  useEffect(() => { if (issuedUrl) linkField.current?.focus() }, [issuedUrl])

  if (state.kind === 'loading') return <p className="privacy-group-lead" role="status">Loading your calendar subscription…</p>
  if (state.kind === 'unavailable') return <p className="privacy-group-lead" role="status">{state.message}</p>

  const { status } = state
  if (!status.available) {
    // Without a gateway the feed answers nobody, even a link issued earlier. A member who has one can still remove it.
    return (
      <div className="settings-form settings-form-wide">
        <div className="privacy-group">
          <p className="privacy-group-lead" role="status">
            Calendar subscriptions are not switched on for this Show Tracker right now{status.active ? ', so your earlier link is not working' : ''}. You can still add a single show to your calendar from its page.
          </p>
          {status.active && (
            <div className="calendar-actions">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('turn-off')}><CalendarX2 aria-hidden="true" />Turn off</Button>
            </div>
          )}
          {error && !confirm && <FieldError>{error}</FieldError>}
        </div>
        <ConfirmDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null) }} title="Turn off calendar subscription?"
          description="Your link is removed. You can turn it on again later with a new link." confirmLabel="Turn off" loadingLabel="Turning off…"
          tone="default" loading={busy} error={error || undefined} onConfirm={() => void run('DELETE')} />
      </div>
    )
  }
  const links = status.url ? calendarAppLinks(status.url) : null

  return (
    <div className="settings-form settings-form-wide">
      <div className="privacy-group">
        <h3 className="privacy-group-title">Going shows in your calendar</h3>
        <p className="privacy-group-lead" role="status">
          {status.active
            ? 'Your calendar subscription is on. Your calendar app adds the shows you mark Going, updates them when a show changes, and removes them when you are no longer going.'
            : 'Subscribe once and your calendar app keeps the shows you mark Going up to date by itself, in Apple Calendar, Google Calendar or Outlook.'}
        </p>

        {status.active && (
          <p className="calendar-checked" data-checked={status.last_fetched_at ? 'yes' : 'no'}>
            {status.last_fetched_at ? <CalendarCheck aria-hidden="true" /> : <CalendarX2 aria-hidden="true" />}
            <span>{status.last_fetched_at
              ? `A calendar app last checked your link on ${when(status.last_fetched_at)}.`
              : 'No calendar app has checked your link yet.'}</span>
          </p>
        )}

        {links && status.url && (
          <div className="calendar-link" role="group" aria-label="Your subscription link">
            <label htmlFor="calendar-subscription-link" className="text-sm font-medium text-foreground">Your subscription link</label>
            <div className="calendar-link-row">
              <Input id="calendar-subscription-link" ref={linkField} readOnly value={status.url} spellCheck={false} autoComplete="off"
                onFocus={(event) => event.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => void copy(status.url!)}><Copy aria-hidden="true" />Copy link</Button>
            </div>
            <p className="calendar-warning">This link is shown only now and cannot be shown again. Anyone who has it can see the shows you are going to, so do not share it. If it leaks, replace it.</p>
            <div className="calendar-actions">
              <Button asChild variant="outline"><a href={links.apple}>Open in Apple Calendar</a></Button>
              <Button asChild variant="outline"><a href={links.google} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a></Button>
              <Button asChild variant="outline"><a href={links.outlook} target="_blank" rel="noopener noreferrer">Add to Outlook</a></Button>
            </div>
          </div>
        )}

        {status.active && !status.url && (
          <p className="privacy-group-lead">For your security the link is not kept anywhere you can read it. To subscribe another calendar, replace the link; calendars using the old link then stop updating.</p>
        )}

        <div className="calendar-actions">
          {!status.active
            ? <Button type="button" disabled={busy} onClick={() => void run('POST')}><CalendarCheck aria-hidden="true" />Turn on calendar subscription</Button>
            : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('replace')}><RefreshCw aria-hidden="true" />Replace link</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('turn-off')}><CalendarX2 aria-hidden="true" />Turn off</Button>
              </>
            )}
        </div>
        {error && !confirm && <FieldError>{error}</FieldError>}

        <details className="calendar-help">
          <summary>How to subscribe, and when your calendar updates</summary>
          <div className="calendar-help-body">
            <h4>Apple Calendar</h4>
            <p>iPhone or iPad: Settings → Calendar → Accounts → Add Account → Other → Add Subscribed Calendar, then paste the link. On a Mac: Calendar → File → New Calendar Subscription, paste the link and choose how often to refresh. Opening the link with “Open in Apple Calendar” starts the same steps.</p>
            <h4>Google Calendar</h4>
            <p>On a computer: calendar.google.com → Other calendars (+) → From URL, paste the link and choose Add calendar. It then also appears in the Google Calendar app. Google decides when to refresh and the interval cannot be changed. It is often several hours and can be a day.</p>
            <h4>Outlook</h4>
            <p>Outlook on the web: Add calendar → Subscribe from web, paste the link and name it. Desktop Outlook: Account Settings → Internet Calendars → New. Microsoft decides when to refresh; changes can take several hours.</p>
            <h4>What to expect</h4>
            <ul>
              <li>Your calendar app asks for updates on its own schedule. Show Tracker cannot make it refresh, so a change you make here is not instant there.</li>
              <li>The calendar shows your Going shows from the last twelve months onward. Maybe and Not going shows are left out.</li>
              <li>Each event carries only the title, time, place and a link back to the show. No notes, tickets, spending or other members.</li>
              <li>If you turn the subscription off or replace the link, remove the old calendar from your app too. Events it already added can stay until you do.</li>
            </ul>
          </div>
        </details>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => { if (!open) setConfirm(null) }}
        title={confirm === 'replace' ? 'Replace your calendar link?' : 'Turn off calendar subscription?'}
        description={confirm === 'replace'
          ? 'You get a new link. Calendars using the current link stop updating until you subscribe with the new one.'
          : 'The link stops working at once. Calendars that use it stop updating, and you can turn it on again later with a new link.'}
        confirmLabel={confirm === 'replace' ? 'Replace link' : 'Turn off'}
        loadingLabel={confirm === 'replace' ? 'Replacing…' : 'Turning off…'}
        tone="default"
        loading={busy}
        error={error || undefined}
        onConfirm={() => void run(confirm === 'replace' ? 'POST' : 'DELETE')}
      />
    </div>
  )
}
