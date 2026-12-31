'use client'

import { useId, useState, type ReactNode } from 'react'
import { BellRing, Send } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Switch } from '@/components/ui/form'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { ATTEMPT_KINDS, attemptOutcome, canSendTest, monitoringNotices, monitoringParts, waitingWords, type MonitoringStatus } from '@/lib/admin-monitoring'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { Facts } from './IntegrationCard'
import './admin-directories.css'
import './discord-admin.css'

// FT-0410 (DEC-1054): the Alerts tab of Integrations & Jobs. Full administrators only; the routes and the database functions check that again. Read from
// and changed through /api/admin/monitoring. No key is entered, held or shown here: they stand in the deployment's own settings. The application knows that
// Pushover accepted a message, not that a phone showed it, and nothing about Healthchecks.io or HetrixTools, so no state of theirs is claimed.

export type MonitoringLoad =
  | { phase: 'loading' }
  | { phase: 'error' }
  /** The demo has no monitoring: the route refuses and says why. */
  | { phase: 'demo'; message: string }
  | { phase: 'ready'; status: MonitoringStatus; at: string }

const ENDPOINT = '/api/admin/monitoring'
const TRY_AGAIN = 'Something went wrong. Try again.'
type Answer = Partial<MonitoringStatus> & { error?: unknown; demo?: unknown }

const ready = (data: Answer | null): MonitoringLoad | null =>
  Array.isArray(data?.alerts?.categories) && Array.isArray(data.alerts.attempts) ? { phase: 'ready', status: data as MonitoringStatus, at: new Date().toISOString() } : null

/** What GET answers. Throws when it could not be read. */
export async function readMonitoring(signal: AbortSignal): Promise<MonitoringLoad> {
  const response = await fetch(ENDPOINT, { cache: 'no-store', signal })
  const data = await response.json().catch(() => null) as Answer | null
  if (data?.demo === true && typeof data.error === 'string') return { phase: 'demo', message: data.error }
  const load = response.ok ? ready(data) : null
  if (!load) throw new Error('load')
  return load
}

/** The server's own sentence where it has one for the administrator, else the general one. */
const refusal = (data: Answer | null) => (typeof data?.error === 'string' ? data.error : TRY_AGAIN)

export function AlertsTab({ load, onLoaded, onReread, onRetry }: {
  load: MonitoringLoad
  /** The state after a change (the route answers with it), so the page and the Overview agree without another read. */
  onLoaded: (load: MonitoringLoad) => void
  /** Reads again in the background: after a test, and when a change may or may not have been saved. */
  onReread: () => void
  onRetry: () => void
}) {
  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading alerts" />
  if (load.phase === 'error') return <ErrorState title="Could not load the alerts" description="Check your connection and try again." onRetry={onRetry} />
  if (load.phase === 'demo') return <EmptyState icon={BellRing} title="Alerts to administrators" description={load.message} />
  return <Alerts status={load.status} onLoaded={onLoaded} onReread={onReread} />
}

function Alerts({ status, onLoaded, onReread }: { status: MonitoringStatus; onLoaded: (load: MonitoringLoad) => void; onReread: () => void }) {
  const { showToast } = useToast()
  const { alerts } = status
  /** The switch being saved ("channel" or a category), or the test being sent: one at a time. */
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ at: string; text: string } | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)

  const turn = async (category: string | null, enabled: boolean): Promise<boolean> => {
    const at = category ?? 'channel'
    setBusy(at)
    setError(null)
    try {
      const response = await fetch(ENDPOINT, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ ...(category ? { category } : {}), enabled }) })
      const data = await response.json().catch(() => null) as Answer | null
      const load = response.ok ? ready(data) : null
      if (load) { onLoaded(load); return true }
      setError({ at, text: refusal(data) })
    } catch {
      setError({ at, text: 'Could not reach Show Tracker. Check your connection and try again.' })
    } finally { setBusy(null) }
    // Saved or not: what stands now is read again, so that no switch shows a guess.
    onReread()
    return false
  }

  const sendTest = async () => {
    setBusy('test')
    setError(null)
    try {
      const response = await fetch(`${ENDPOINT}/test`, { method: 'POST', cache: 'no-store' })
      const data = await response.json().catch(() => null) as Answer | null
      if (response.ok) showToast({ title: 'Test accepted by Pushover', description: 'Check that it arrived on the phone.', type: 'success', duration: 6000 })
      else setError({ at: 'test', text: refusal(data) })
    } catch {
      setError({ at: 'test', text: 'No answer came back, so the test may still arrive. Look at the attempts below before you send another.' })
    } finally { setBusy(null) }
    onReread()
  }

  const problem = (at: string) => error?.at === at && <Alert tone="danger">{error.text}</Alert>
  const setUp = canSendTest(alerts.setup)
  return (
    <div className="admin-directory-page">
      {monitoringNotices(status).map(({ tone, text }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      {alerts.setup === 'tests_only' && <Alert tone="info">This is not production. Only a test can be sent from here, whatever is turned on.</Alert>}

      <Section title="Alerts by Pushover" lede="Tells the phone set up with Pushover when something in Show Tracker stops working. Every change and every test is in the Audit Log.">
        <ul className="integrations-rows">
          <Row title="Send alerts" text={alerts.enabled ? 'On, for what is chosen below.' : setUp ? 'Off. Nothing is sent.' : 'Off. Set up Pushover first.'}>
            {(props) => <Switch {...props} checked={alerts.enabled} disabled={busy !== null || (!alerts.enabled && !setUp)}
              onCheckedChange={(enabled) => { setError(null); if (enabled) void turn(null, true); else setConfirmOff(true) }} />}
          </Row>
          <Row title="Test message" text={setUp ? 'Works while alerts are off too. One a minute.' : 'Set up Pushover first.'}>
            {({ 'aria-describedby': note }) => <Button variant="ghost" size="sm" aria-describedby={note} onClick={() => void sendTest()} loading={busy === 'test'} disabled={busy !== null || !setUp}><Send aria-hidden="true" />Send test</Button>}
          </Row>
        </ul>
        {!confirmOff && problem('channel')}
        {problem('test')}
      </Section>

      <Section title="What to alert about" lede={alerts.enabled ? 'Turning one off also drops its messages that are still waiting.' : 'Alerts are off, so nothing is sent, whatever is chosen here. The choice counts once they are on.'}>
        <ul className="integrations-rows">
          {alerts.categories.map(({ id, label, description, enabled }) => (
            <Row key={id} title={label} text={description}>
              {(props) => <Switch {...props} checked={enabled} disabled={busy !== null} onCheckedChange={(next) => void turn(id, next)} />}
            </Row>
          ))}
        </ul>
        {alerts.categories.map(({ id }) => <div key={id} className="contents">{problem(id)}</div>)}
      </Section>

      <Section title="Newest attempts" lede="“Accepted by Pushover” is all that is known: not whether the phone showed it. Attempts are kept for 60 days, and the newest 20 are listed.">
        <Facts rows={[
          ['Last 24 hours', `${alerts.last_day.sent} accepted · ${alerts.last_day.failed} not sent · ${alerts.last_day.unknown} uncertain`],
          ['Last accepted', formatAdminTimestamp(alerts.last_sent_at, 'None recorded')],
          ['Waiting', waitingWords(alerts.waiting)],
          ...(alerts.paused_until ? [['Paused until', formatAdminTimestamp(alerts.paused_until)] as [string, string]] : []),
        ]} />
        {alerts.waiting > 0 && <p className="discord-note">Held back by a pause, a limit or a failed attempt. They are tried again when something is next reported.</p>}
        {alerts.attempts.length === 0 ? <p className="admin-card-lede">Nothing has been sent yet.</p> : (
          <div className="admin-runs-wrap">
            <table className="admin-runs admin-runs-stack" role="table">
              <caption className="sr-only">Newest attempts to send an alert</caption>
              <thead role="rowgroup"><tr role="row">{['About', 'Kind', 'Outcome', 'Time'].map((name) => <th key={name} scope="col" role="columnheader">{name}</th>)}</tr></thead>
              <tbody role="rowgroup">
                {alerts.attempts.map((attempt, index) => {
                  const { text, tone, why } = attemptOutcome(attempt)
                  return (
                    <tr key={`${attempt.requested_at} ${index}`} role="row">
                      <td role="cell">{attempt.subject}</td>
                      <td role="cell" data-label="Kind">{ATTEMPT_KINDS[attempt.stage]}</td>
                      <td role="cell" data-label="Outcome"><span className="discord-count-list">{tone ? <Badge variant={tone}>{text}</Badge> : text}{why && <span>{why}</span>}</span></td>
                      <td role="cell" data-label="Time">{formatAdminTimestamp(attempt.requested_at)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Set up" lede="Each part is optional and is set up in the deployment’s own settings. No key is entered or shown here.">
        <ul className="integrations-rows">
          {monitoringParts(status).map(({ name, state, text }) => (
            <li key={name}>
              <div className="integrations-row-text"><h3>{name}</h3><p>{text}</p></div>
              <span className="flex-none">{state}</span>
            </li>
          ))}
        </ul>
        <p className="discord-note">Healthchecks.io and HetrixTools send their messages themselves, and how often they look is set there. Show Tracker does not know their state.</p>
      </Section>

      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title="Turn off alerts?"
        description={`Nothing is sent by Pushover until they are turned on again.${alerts.waiting ? ` ${waitingWords(alerts.waiting)} still waiting will be dropped.` : ''} The choices below are kept, and Healthchecks.io and HetrixTools go on by themselves.`}
        confirmLabel="Turn off" loadingLabel="Turning off…" loading={busy === 'channel'} error={error?.at === 'channel' ? error.text : ''}
        onConfirm={() => { void turn(null, false).then((done) => { if (done) setConfirmOff(false) }) }} />
    </div>
  )
}

function Section({ title, lede, children }: { title: string; lede: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="discord-section" aria-labelledby={id}>
      <h2 id={id} className="discord-section-title">{title}</h2>
      <p className="admin-card-lede">{lede}</p>
      {children}
    </section>
  )
}

/** A name with its sentence and one control, which takes both as its label and description. */
function Row({ title, text, children }: { title: string; text: string; children: (props: { 'aria-labelledby': string; 'aria-describedby': string }) => ReactNode }) {
  const id = useId()
  return (
    <li>
      <div className="integrations-row-text"><h3 id={id}>{title}</h3><p id={`${id}-text`}>{text}</p></div>
      {children({ 'aria-labelledby': id, 'aria-describedby': `${id}-text` })}
    </li>
  )
}
