'use client'

import { useEffect, useRef, useState } from 'react'
import { CalendarCheck, CalendarDays, CalendarX2, Copy, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FieldError } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { CalendarPreview } from '@/components/settings/SettingsPreviews'
import { useCopy } from '@/lib/hooks/use-copy'
import { calendarAppLinks } from '@/lib/calendar-subscription'
import type { CalendarSubscription } from '@/lib/hooks/use-calendar-subscription'

// Settings → Calendar (FT-0053). A member's personal calendar subscription: the Going shows in Apple, Google or Outlook
// Calendar, kept up to date by the calendar application itself. The link is a credential: it is made when the member turns
// the subscription on or replaces it, shown once, and held only in this component's state (never stored in the browser).
// The server keeps a digest, so it cannot show the link again. "Checked" means a calendar application really fetched the
// feed (the server records it at most every 30 minutes); it says nothing about when that application shows changes.

const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

/** `subscription` is held by the Settings workspace, which also shows it on the Board: a link turned on there is copied here. */
export function CalendarSettings({ subscription }: { subscription: CalendarSubscription }) {
  const copyLink = useCopy()
  const { state, busy, error, run: runRequest } = subscription
  const [confirm, setConfirm] = useState<'replace' | 'turn-off' | null>(null)
  const linkField = useRef<HTMLInputElement>(null)
  const turnOn = useRef<HTMLButtonElement>(null)
  const changed = useRef(false)

  const run = async (method: 'POST' | 'DELETE') => {
    if (!await runRequest(method)) return
    changed.current = confirm !== null
    setConfirm(null)
  }

  /** After a change the button that asked may be gone: the keyboard goes to the new link, or to the button that turns it on again. */
  const focusAfterChange = (event: Event) => {
    const target = changed.current ? linkField.current ?? turnOn.current : null
    changed.current = false
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  const copy = async (url: string) => {
    if (await copyLink(url, 'Calendar link', { description: 'Paste it into your calendar app. Keep it private.' })) return
    // The shared failure message says to copy it by hand: leave the link selected so that is one gesture.
    linkField.current?.select()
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
        <div className="privacy-group settings-group settings-block">
          <p className="privacy-group-lead" role="status">
            Calendar subscriptions are not switched on right now{status.active ? ', so your earlier link is not working' : ''}. You can still add a single show to your calendar from its page.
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
      <CalendarPreview on={status.active} />
      <div className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-section-title">Going shows in your calendar</h3>
          <p className="settings-section-lead" role="status">
            {status.active
              ? 'Subscription on. Your calendar app adds the shows you mark Going and keeps them up to date.'
              : 'Subscribe once and your calendar app keeps your Going shows up to date by itself.'}
          </p>
        </div>

        <div className="settings-group">
        <div className="settings-item">
          <span className="settings-item-icon" data-tone={status.active ? 'success' : undefined} aria-hidden="true">
            {status.active ? <CalendarCheck /> : <CalendarDays />}
          </span>
          <div className="settings-item-text">
            <p className="settings-item-title">Calendar subscription</p>
            {status.active && (
              <p className="settings-item-body calendar-checked" data-checked={status.last_fetched_at ? 'yes' : 'no'}>
                {status.last_fetched_at
                  ? `A calendar app last checked your link on ${when(status.last_fetched_at)}.`
                  : 'No calendar app has checked your link yet.'}
              </p>
            )}
          </div>
          <Badge variant={status.active ? 'success' : 'neutral'}>{status.active ? 'On' : 'Off'}</Badge>
        </div>

        {links && status.url && (
          <div className="calendar-link" role="group" aria-label="Your subscription link">
            <label htmlFor="calendar-subscription-link" className="settings-item-label">Your subscription link</label>
            <div className="calendar-link-row">
              <Input id="calendar-subscription-link" ref={linkField} readOnly value={status.url} spellCheck={false} autoComplete="off"
                onFocus={(event) => event.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => void copy(status.url!)}><Copy aria-hidden="true" />Copy link</Button>
            </div>
            <p className="calendar-warning">This link is shown only now. Anyone who has it can see the shows you are going to, so keep it private. If it leaks, replace it.</p>
            <div className="calendar-actions">
              <Button asChild variant="outline"><a href={links.apple}>Open in Apple Calendar</a></Button>
              <Button asChild variant="outline"><a href={links.google} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a></Button>
              <Button asChild variant="outline"><a href={links.outlook} target="_blank" rel="noopener noreferrer">Add to Outlook</a></Button>
            </div>
          </div>
        )}

        {status.active && !status.url && (
          <p className="settings-item-body settings-block">For your security the link can’t be shown again. To subscribe another calendar, replace the link; calendars using the old one stop updating.</p>
        )}

        <div className="calendar-actions settings-block">
          {!status.active
            ? <Button ref={turnOn} type="button" loading={busy} onClick={() => void run('POST')}>{!busy && <CalendarCheck aria-hidden="true" />}Turn on calendar subscription</Button>
            : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('replace')}><RefreshCw aria-hidden="true" />Replace link</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('turn-off')}><CalendarX2 aria-hidden="true" />Turn off</Button>
              </>
            )}
        </div>
        </div>
        {error && !confirm && <FieldError>{error}</FieldError>}

        <details className="calendar-help settings-more">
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
              <li>Your calendar app refreshes on its own schedule, so changes are not instant there.</li>
              <li>It includes Going shows from the last twelve months onward, with only the title, time, place and a link back. No notes, tickets or spending.</li>
              <li>If you turn the subscription off or replace the link, remove the old calendar from your app too.</li>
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
        onCloseAutoFocus={focusAfterChange}
      />
    </div>
  )
}
