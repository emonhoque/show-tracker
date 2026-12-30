'use client'

// The presales members have added to this show, with the state of each Discord reminder (FT-0314). Every member sees the
// list and any shareable code; the member who added a presale, and administrators, can correct or cancel it while its
// reminder has not been delivered. Nothing here talks to Discord: the presale bot claims the deliveries the database
// schedules (docs: operations/BOT-SERVICE-CONTRACT.md). In the public demo no presale can be
// added, because no reminder is ever delivered there.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ExternalLink, Pencil, Plus, X } from 'lucide-react'
import { PresaleDialog } from '@/components/PresaleDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CopyButton } from '@/components/ui/copy-button'
import { DEMO_UI } from '@/lib/demo/presentation'
import { failureText } from '@/lib/failure-text'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import {
  ANNOUNCEMENT_STATE_LABELS, PRESALE_REMINDER_LEAD_MINUTES, PRESALE_TYPE_LABELS, REMINDER_STATE_LABELS, formatPresaleStart,
  type PresaleReminderState, type ShowPresale,
} from '@/lib/presales'

const STATE_TONE: Record<PresaleReminderState, 'info' | 'success' | 'danger' | 'warning' | 'neutral' | 'outline'> = {
  scheduled: 'info', delivering: 'info', sent: 'success', failed: 'danger', uncertain: 'warning', not_sent: 'warning', none: 'outline', cancelled: 'outline',
}

export function ShowPresales({ showId }: { showId: string }) {
  const url = `/api/shows/${showId}/presales`
  const first = useFirstAnswer<{ presales: ShowPresale[] }>(url)
  const [presales, setPresales] = useState<ShowPresale[] | null>(first?.data.presales ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<ShowPresale | 'new' | null>(null)
  const [cancelling, setCancelling] = useState<ShowPresale | null>(null)
  const [cancelBusy, setCancelBusy] = useState(false)
  const [cancelError, setCancelError] = useState('')
  // Closed until the member opens it: the heading still says how many presales there are.
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const section = useRef<HTMLElement>(null)

  // A presale reminder links to `#presales`: the section is opened and brought into view, so the code and the sale page are there at once.
  useEffect(() => {
    const follow = () => {
      if (window.location.hash !== '#presales') return
      setOpen(true)
      requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'start' }))
    }
    queueMicrotask(follow)
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const keep = answerKeeper(url)
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (!response.ok) throw new Error('Could not load presales')
      const data = await response.json()
      if (signal?.aborted) return
      keep(data)
      setPresales(Array.isArray(data.presales) ? data.presales : [])
      setFailed(false)
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading presales:', error)
      setFailed(true)
    }
  }, [url])

  const given = first?.current === true && attempt === 0
  useEffect(() => {
    if (given) return
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt, given])

  const reload = () => setAttempt((count) => count + 1)

  const confirmCancel = async () => {
    if (!cancelling) return
    setCancelBusy(true)
    setCancelError('')
    try {
      const response = await fetch(`/api/shows/${showId}/presales/${cancelling.id}`, { method: 'DELETE' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Could not cancel the presale')
      setCancelling(null)
      reload()
    } catch (caught) {
      setCancelError(failureText(caught, 'Something went wrong. Try again.'))
    } finally {
      setCancelBusy(false)
    }
  }

  return (
    <section ref={section} id="presales" className="show-detail-section" aria-labelledby="show-presales-title">
      <h2 id="show-presales-title" className="text-base font-bold">
        <button type="button" className="presale-section-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
          <span className="presale-section-title">Presales</span>
          <span className="presale-section-pending">{presales ? (presales.length === 0 ? 'None yet' : presales.length === 1 ? '1 presale' : `${presales.length} presales`) : failed ? 'Could not load' : ''}</span>
          <ChevronDown aria-hidden="true" className={`presale-section-chevron${open ? ' presale-section-chevron-open' : ''}`} />
        </button>
      </h2>
      <div id={panelId} hidden={!open}>
      {!DEMO_UI && <Button type="button" variant="outline" className="mb-3" onClick={() => setEditing('new')}><Plus aria-hidden="true" />Add presale</Button>}
      <p className="mb-2 text-sm text-muted-foreground">
        {DEMO_UI
          ? 'Presale reminders are not connected in the demo, so no presale can be added here.'
          : `The group is reminded in Discord ${PRESALE_REMINDER_LEAD_MINUTES} minutes before a presale starts. If you are Going or Maybe and have no ticket yet, Show Tracker reminds you too.`}
      </p>
      {failed && (
        <div role="alert" className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">Could not load the presales.</p>
          <Button type="button" variant="outline" size="sm" onClick={reload}>Try again</Button>
        </div>
      )}
      {presales && presales.length === 0 && <p className="text-sm text-muted-foreground">No presales yet.</p>}
      {presales && presales.length > 0 && (
        <ul className="grid gap-2">
          {presales.map((presale) => {
            const cancelled = presale.reminder_state === 'cancelled'
            return (
              <li key={presale.id} className="grid gap-2 rounded-control border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cancelled ? 'font-semibold line-through' : 'font-semibold'}>{PRESALE_TYPE_LABELS[presale.presale_type]}{presale.presale_type === 'general_sale' ? '' : ' presale'}</span>
                  <span className="text-sm text-muted-foreground">{presale.provider}</span>
                  <Badge variant={STATE_TONE[presale.reminder_state]} className="ms-auto">{REMINDER_STATE_LABELS[presale.reminder_state]}</Badge>
                </div>
                <p className="text-sm">{formatPresaleStart(presale.starts_at, presale.time_zone)}</p>
                {presale.announcement_state && !cancelled && (
                  <p className="text-sm text-muted-foreground">{ANNOUNCEMENT_STATE_LABELS[presale.announcement_state]}</p>
                )}
                {presale.shareable_code && !cancelled && (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Code <code className="rounded-chip bg-surface-raised px-1.5 py-0.5 font-mono font-semibold">{presale.shareable_code}</code></span>
                    <CopyButton what="Presale code" text={presale.shareable_code} variant="ghost" size="sm" />
                  </p>
                )}
                {presale.link && !cancelled && (
                  <a className="inline-flex w-fit items-center gap-1 text-sm underline underline-offset-2" href={presale.link} target="_blank" rel="noopener noreferrer">
                    Open the sale page<ExternalLink aria-hidden="true" className="size-3.5" /><span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
                {presale.can_manage && !cancelled && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setEditing(presale)}><Pencil aria-hidden="true" />Edit</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => { setCancelError(''); setCancelling(presale) }}><X aria-hidden="true" />Cancel presale</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      </div>
      <PresaleDialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }} showId={showId}
        presale={editing === 'new' ? null : editing} onSaved={reload} />
      <ConfirmDialog open={cancelling !== null} onOpenChange={(open) => { if (!open) setCancelling(null) }}
        title="Cancel this presale?"
        description="Nobody is reminded of it any more, and an announcement already posted in Discord is removed."
        cancelLabel="Keep presale" confirmLabel="Cancel presale" loadingLabel="Cancelling…" loading={cancelBusy} error={cancelError} onConfirm={() => void confirmCancel()} />
    </section>
  )
}
