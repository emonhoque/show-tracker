'use client'

// Calendar subscription on the Calendar page (FT-0053): a Subscribe button in the calendar's header and a small card beside
// the agenda, both opening one dialog, so a member can subscribe without going to Settings. The credential rules are
// unchanged: the link is made when the subscription is turned on or replaced, shown once and never stored (see
// lib/hooks/use-calendar-subscription.ts). Settings → Calendar stays the place to manage it with the full help text.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CalendarCheck, CalendarPlus, CalendarX2, Check, Copy, RefreshCw } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { calendarAppLinks } from '@/lib/calendar-subscription'
import type { CalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
import './calendar-subscribe.css'

const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

/** The header button. It says what is true: Subscribe until a subscription exists, then Synced. */
export function CalendarSubscribeButton({ subscription, onOpen, className }: { subscription: CalendarSubscription; onOpen: () => void; className?: string }) {
  const { state } = subscription
  const synced = state.kind === 'ready' && state.status.available && state.status.active
  return (
    <ActionButton type="button" className={className} onClick={onOpen} aria-haspopup="dialog">
      {synced ? <CalendarCheck aria-hidden="true" /> : <CalendarPlus aria-hidden="true" />}
      {synced ? 'Synced' : 'Subscribe'}
      <span className="sr-only"> to your Going shows calendar</span>
    </ActionButton>
  )
}

/** The card beside the agenda: an invitation while there is no subscription, a quiet status once there is one. */
export function CalendarSyncCard({ subscription, onOpen }: { subscription: CalendarSubscription; onOpen: () => void }) {
  const { state } = subscription
  if (state.kind !== 'ready' || !state.status.available) return null
  const { status } = state
  return (
    <section className="cal-sync" aria-labelledby="cal-sync-title" data-active={status.active ? '' : undefined}>
      <span className="cal-sync-icon" aria-hidden="true">{status.active ? <CalendarCheck /> : <CalendarPlus />}</span>
      <div className="cal-sync-copy">
        <h3 id="cal-sync-title">{status.active ? 'Calendar sync is on' : 'Take your shows with you'}</h3>
        <p>
          {status.active
            ? status.last_fetched_at ? `Your calendar app last checked on ${when(status.last_fetched_at)}.` : 'Waiting for your calendar app’s first check.'
            : 'Subscribe once and every show you mark Going shows up in Apple, Google or Outlook Calendar.'}
        </p>
      </div>
      {status.active
        ? <Button type="button" variant="outline" size="sm" onClick={onOpen}>Manage</Button>
        : <Button type="button" onClick={onOpen}><CalendarPlus aria-hidden="true" />Subscribe</Button>}
    </section>
  )
}

export function CalendarSubscribeDialog({ subscription, open, onOpenChange }: { subscription: CalendarSubscription; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { state, busy, error, clearError, run } = subscription
  const { showToast } = useToast()
  const [confirm, setConfirm] = useState<'replace' | 'turn-off' | null>(null)
  const linkField = useRef<HTMLInputElement>(null)
  const issuedUrl = state.kind === 'ready' ? state.status.url : undefined

  // The link was just issued: put the keyboard and screen reader on it so it can be copied at once.
  useEffect(() => { if (open && issuedUrl) linkField.current?.focus() }, [open, issuedUrl])

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      showToast({ title: 'Link copied', description: 'Paste it into your calendar app. Keep it private.', type: 'success', duration: 3000 })
    } catch {
      linkField.current?.select()
      showToast({ title: 'Press Ctrl+C or long-press to copy', description: 'The link is selected.', type: 'info', duration: 4000 })
    }
  }
  const change = async (method: 'POST' | 'DELETE') => { if (await run(method)) setConfirm(null) }
  const close = (next: boolean) => { if (!next) clearError(); onOpenChange(next) }

  let title = 'Add your shows to your calendar'
  let description: string = 'Your Going shows, kept up to date by your calendar app.'
  let body: React.ReactNode
  let footer: React.ReactNode = <Button type="button" variant="outline" onClick={() => close(false)}>Close</Button>

  if (state.kind === 'loading') {
    body = <p className="cal-sub-note" role="status"><Spinner />Loading your calendar subscription…</p>
  } else if (state.kind === 'unavailable') {
    body = <p className="cal-sub-note" role="status">{state.message}</p>
  } else if (!state.status.available) {
    const { status } = state
    body = <p className="cal-sub-note" role="status">
      Calendar subscriptions are not switched on for this Show Tracker right now{status.active ? ', so your earlier link is not working' : ''}. You can still add a single show to your calendar from its page.
    </p>
    if (status.active) footer = (
      <>
        <Button type="button" variant="outline" onClick={() => close(false)}>Close</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('turn-off')}><CalendarX2 aria-hidden="true" />Turn off</Button>
      </>
    )
  } else if (state.status.url) {
    // Just issued: the one moment the link can be seen.
    const { url } = state.status
    const links = calendarAppLinks(url)
    title = 'Your calendar link is ready'
    description = 'Choose your calendar app, or copy the link and paste it in yourself.'
    body = (
      <div className="cal-sub-stack">
        <div className="cal-sub-apps">
          <Button asChild variant="outline"><a href={links.apple}>Apple Calendar</a></Button>
          <Button asChild variant="outline"><a href={links.google} target="_blank" rel="noopener noreferrer">Google Calendar</a></Button>
          <Button asChild variant="outline"><a href={links.outlook} target="_blank" rel="noopener noreferrer">Outlook</a></Button>
        </div>
        <div className="cal-sub-link" role="group" aria-label="Your subscription link">
          <label htmlFor="cal-sub-link" className="text-sm font-medium text-foreground">Your subscription link</label>
          <div className="cal-sub-link-row">
            <Input id="cal-sub-link" ref={linkField} readOnly value={url} spellCheck={false} autoComplete="off" onFocus={(event) => event.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => void copy(url)}><Copy aria-hidden="true" />Copy</Button>
          </div>
        </div>
        <p className="cal-sub-warning">This link is shown only now and cannot be shown again. Anyone who has it can see the shows you are going to, so do not share it. If it leaks, replace it in Settings.</p>
      </div>
    )
    footer = <Button type="button" onClick={() => close(false)}>Done</Button>
  } else if (state.status.active) {
    const { status } = state
    title = 'Calendar sync is on'
    description = status.last_fetched_at ? `A calendar app last checked your link on ${when(status.last_fetched_at)}.` : 'No calendar app has checked your link yet.'
    body = (
      <div className="cal-sub-stack">
        <p className="cal-sub-note">For your security the link is not kept anywhere you can read it. To subscribe another calendar, replace the link; calendars using the old link then stop updating.</p>
        <p className="cal-sub-note">Setup steps for each calendar app are in <Link href="/profile/settings/calendar" className="cal-sub-link-text">Settings → Calendar</Link>.</p>
      </div>
    )
    footer = (
      <>
        <Button type="button" variant="outline" onClick={() => close(false)}>Close</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('replace')}><RefreshCw aria-hidden="true" />Replace link</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm('turn-off')}><CalendarX2 aria-hidden="true" />Turn off</Button>
      </>
    )
  } else {
    body = (
      <div className="cal-sub-stack">
        <ul className="cal-sub-points" role="list">
          <li><Check aria-hidden="true" /><span>Shows you mark <strong>Going</strong> appear in Apple, Google or Outlook Calendar.</span></li>
          <li><Check aria-hidden="true" /><span>Changes and cancellations follow along; you add nothing by hand.</span></li>
          <li><Check aria-hidden="true" /><span>Each event carries only the title, time, place and a link back. No notes, tickets or spending.</span></li>
        </ul>
        <p className="cal-sub-note">You get a private link to give your calendar app. Your app decides when to refresh, often every few hours.</p>
        {error && <FieldError>{error}</FieldError>}
      </div>
    )
    footer = (
      <>
        <Button type="button" variant="outline" onClick={() => close(false)}>Not now</Button>
        <Button type="button" loading={busy} onClick={() => void run('POST')}><CalendarCheck aria-hidden="true" />Turn on subscription</Button>
      </>
    )
  }

  return (
    <>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent size="form" busy={busy}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogBody>{body}</DialogBody>
          <DialogFooter>{footer}</DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(next) => { if (!next) { setConfirm(null); clearError() } }}
        title={confirm === 'replace' ? 'Replace your calendar link?' : 'Turn off calendar subscription?'}
        description={confirm === 'replace'
          ? 'You get a new link. Calendars using the current link stop updating until you subscribe with the new one.'
          : 'The link stops working at once. Calendars that use it stop updating, and you can turn it on again later with a new link.'}
        confirmLabel={confirm === 'replace' ? 'Replace link' : 'Turn off'}
        loadingLabel={confirm === 'replace' ? 'Replacing…' : 'Turning off…'}
        tone="default"
        loading={busy}
        error={error || undefined}
        onConfirm={() => void change(confirm === 'replace' ? 'POST' : 'DELETE')}
      />
    </>
  )
}
