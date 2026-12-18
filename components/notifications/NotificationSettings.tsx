'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label, Switch } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { ReminderLead } from '@/lib/notifications/categories'
import { PUSH_COPY, type PushState } from '@/lib/notifications/push-support'
import { SCHEDULED_CATEGORIES, availabilityRows } from '@/lib/notifications/availability'
import { Badge } from '@/components/ui/badge'
import { deviceLabel, enablePush, forgetThisDevice, readPushState } from '@/lib/notifications/push-client'
import './notifications.css'

/*
 * Settings → Notifications (FT-0227): what reaches the Notification Center, what also pushes to a device, when it is quiet,
 * and which devices are signed up. Every control saves at once or with one explicit button and says what happened.
 * Push is opt-in: nothing asks the browser for permission until the member presses "Turn on for this device".
 */

interface CategoryChoice { id: string; label: string; description: string; inApp: boolean; push: boolean }
interface Choices {
  categories: CategoryChoice[]
  settings: { quietEnabled: boolean; quietStart: string; quietEnd: string; timezone: string; reminderLead: ReminderLead; lockScreenDetails: boolean }
  reminderLeads: { id: ReminderLead; label: string; summary: string }[]
  demo?: boolean
  /** Whether the scheduled notifications run (availability.ts). */
  scheduled?: boolean
}
interface Device { id: string; label: string | null; digest: string; createdAt: string; lastSuccessAt: string | null }
interface PushInfo { configured: boolean; publicKey: string | null; devices: Device[]; demo?: boolean }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null)

export function NotificationSettings() {
  const { showToast } = useToast()
  const say = (title: string, type: 'success' | 'error' = 'success') => showToast({ title, type })
  const quietId = useId()
  const [choices, setChoices] = useState<Choices | null>(null)
  const [push, setPush] = useState<PushInfo | null>(null)
  const [state, setState] = useState<{ state: PushState; digest: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [quiet, setQuiet] = useState({ start: '22:00', end: '08:00' })
  const [quietError, setQuietError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [preferences, devices] = await Promise.all([fetch('/api/notifications/preferences'), fetch('/api/notifications/push')])
      if (!preferences.ok || !devices.ok) throw new Error('load')
      const nextChoices = await preferences.json() as Choices
      const nextPush = await devices.json() as PushInfo
      setChoices(nextChoices)
      setPush(nextPush)
      setQuiet({ start: nextChoices.settings.quietStart, end: nextChoices.settings.quietEnd })
      setState(await readPushState(nextPush.configured))
      setError(null)
    } catch {
      setError('Your notification settings could not be loaded.')
    }
  }, [])

  useEffect(() => { queueMicrotask(() => { void load() }) }, [load])

  async function save(body: unknown, success?: string) {
    const response = await fetch('/api/notifications/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const payload = await response.json().catch(() => ({})) as Choices & { error?: string }
    if (!response.ok) { say(payload.error ?? 'Your choices could not be saved.', 'error'); return false }
    setChoices(payload)
    if (success) say(success)
    return true
  }

  const changeCategory = (id: string, change: Partial<Pick<CategoryChoice, 'inApp' | 'push'>>) => {
    if (!choices) return
    const current = choices.categories.find((category) => category.id === id)
    if (!current) return
    void save({ categories: [{ id, inApp: change.inApp ?? current.inApp, push: change.push ?? current.push }] })
  }

  const fullSettings = (change: Partial<Choices['settings']>) => {
    const own = choices!.settings
    return { quietEnabled: own.quietEnabled, quietStart: own.quietStart, quietEnd: own.quietEnd, timezone: own.timezone, reminderLead: own.reminderLead, lockScreenDetails: own.lockScreenDetails, ...change }
  }

  async function saveQuietTimes() {
    if (!choices) return
    if (quiet.start === quiet.end) { setQuietError('Quiet hours need different start and end times.'); return }
    setQuietError(null)
    await save({ settings: fullSettings({ quietStart: quiet.start, quietEnd: quiet.end }) }, 'Quiet hours saved.')
  }

  async function turnOn() {
    if (!push?.publicKey) return
    setBusy(true)
    const result = await enablePush(push.publicKey, deviceLabel())
    setBusy(false)
    if (!result.ok) {
      say(result.reason === 'denied' ? PUSH_COPY.denied.title : (result.message ?? 'Notifications could not be turned on for this device.'), 'error')
    } else {
      say('Notifications are on for this device.')
    }
    await load()
  }

  async function turnOff() {
    setBusy(true)
    await forgetThisDevice()
    setBusy(false)
    say('Notifications are off for this device.')
    await load()
  }

  async function removeDevice(device: Device) {
    setBusy(true)
    const response = await fetch('/api/notifications/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: device.id }) })
    setBusy(false)
    if (!response.ok) say('That device could not be removed.', 'error')
    await load()
  }

  async function sendTest() {
    setBusy(true)
    const response = await fetch('/api/notifications/push/test', { method: 'POST' })
    const payload = await response.json().catch(() => ({})) as { error?: string }
    setBusy(false)
    if (response.ok) say('A test notification is on its way to your devices.')
    else say(payload.error ?? 'The test could not be sent.', 'error')
  }

  if (error) return <ErrorState title="Notifications" description={error} onRetry={() => { setError(null); void load() }} />
  if (!choices || !push || !state) return <div aria-busy="true"><Skeleton className="h-40 w-full" /></div>

  const demo = choices.demo === true
  const copy = PUSH_COPY[state.state]
  const own = choices.settings
  const scheduled = choices.scheduled === true
  const rows = availabilityRows(scheduled, state.state)

  return (
    <div className="notification-settings">
      <section className="notification-section" aria-labelledby="notification-works-heading">
        <h3 id="notification-works-heading" className="notification-section-title">What works today</h3>
        <Card className="notification-card">
          <ul className="notification-availability">
            {rows.map((row) => (
              <li key={row.id} className="notification-availability-row">
                <div>
                  <p className="notification-availability-name">{row.title}</p>
                  <p className="notification-availability-detail">{row.detail}</p>
                </div>
                <Badge variant={row.status === 'working' ? 'success' : row.status === 'waiting' ? 'warning' : 'outline'}>{row.label}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="notification-section" aria-labelledby="notification-push-heading">
        <h3 id="notification-push-heading" className="notification-section-title">This device</h3>
        <Card className="notification-card">
          <div className="notification-push-state" role="status">
            <h4>{demo ? 'Push is not available in the demo' : copy.title}</h4>
            <p>{demo ? 'The demo does not send notifications. You can look around the Notification Center.' : copy.detail}</p>
          </div>
          {!demo && (
            <div className="notification-push-actions">
              {state.state === 'ready' && <Button onClick={turnOn} disabled={busy}>Turn on for this device</Button>}
              {state.state === 'enabled' && (
                <>
                  <Button variant="outline" onClick={sendTest} disabled={busy}>Send a test</Button>
                  <Button variant="ghost" onClick={turnOff} disabled={busy}>Turn off for this device</Button>
                </>
              )}
            </div>
          )}
        </Card>

        {push.devices.length > 0 && (
          <>
            <h4 className="notification-section-lead">Your devices</h4>
            <ul className="notification-devices">
              {push.devices.map((device) => (
                <li key={device.id} className="notification-device">
                  <div>
                    <p className="notification-device-name">{device.label ?? 'A device'}{device.digest === state.digest ? ' (this one)' : ''}</p>
                    <p className="notification-device-meta">
                      Added {when(device.createdAt)}{device.lastSuccessAt ? `, last notified ${when(device.lastSuccessAt)}` : ', not notified yet'}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void removeDevice(device)} disabled={busy}
                    aria-label={`Remove ${device.label ?? 'this device'}`}>Remove</Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="notification-section" aria-labelledby="notification-categories-heading">
        <h3 id="notification-categories-heading" className="notification-section-title">What you hear about</h3>
        <p className="notification-section-lead">
          “In the app” lists it in your Notification Center. “Push” also sends it to the devices above. Turn both off to stop a category entirely.
        </p>
        <Card className="notification-card">
          <div className="notification-category-head" aria-hidden="true"><span>Category</span><span>In the app</span><span>Push</span></div>
          <ul className="notification-categories">
            {choices.categories.map((category) => (
              <li key={category.id} className="notification-category-row">
                <div>
                  <p className="notification-category-name">{category.label}</p>
                  <p className="notification-category-description">{category.description}</p>
                  {!scheduled && SCHEDULED_CATEGORIES.includes(category.id) && (
                    <p className="notification-category-description"><Badge variant="warning">Coming soon</Badge> Your choice is saved and will apply when notifications become available.</p>
                  )}
                </div>
                <div className="notification-switch">
                  <Switch checked={category.inApp} disabled={demo}
                    aria-label={`${category.label}, in the app`}
                    onCheckedChange={(checked) => changeCategory(category.id, { inApp: checked })} />
                </div>
                <div className="notification-switch">
                  <Switch checked={category.push} disabled={demo}
                    aria-label={`${category.label}, push to your devices`}
                    onCheckedChange={(checked) => changeCategory(category.id, { push: checked })} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="notification-section" aria-labelledby="notification-timing-heading">
        <h3 id="notification-timing-heading" className="notification-section-title">Timing and privacy</h3>
        <Card className="notification-card">
          <div className="grid gap-1.5">
            <Label htmlFor={`${quietId}-lead`}>Show reminders</Label>
            {!scheduled && <p className="notification-section-lead">Reminders are coming soon. This choice is saved and will apply when they become available.</p>}
            <NativeSelect id={`${quietId}-lead`} value={own.reminderLead} disabled={demo}
              onChange={(event) => void save({ settings: fullSettings({ reminderLead: event.target.value as ReminderLead }) })}>
              {choices.reminderLeads.map((lead) => <option key={lead.id} value={lead.id}>{lead.label} ({lead.summary})</option>)}
            </NativeSelect>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label id={`${quietId}-quiet`}>Quiet hours for push</Label>
            <Switch checked={own.quietEnabled} disabled={demo} aria-labelledby={`${quietId}-quiet`}
              onCheckedChange={(checked) => void save({ settings: fullSettings({ quietEnabled: checked }) })} />
          </div>
          <p className="notification-section-lead">
            Push is held until quiet hours end, in {own.timezone.replace(/_/g, ' ')} time. Your Notification Center is never held back.
            A show that starts within a few hours is the one exception: you are told right away.
          </p>
          {own.quietEnabled && (
            <>
              <div className="notification-quiet-times">
                <div className="grid gap-1.5">
                  <Label htmlFor={`${quietId}-start`}>From</Label>
                  <Input id={`${quietId}-start`} type="time" value={quiet.start} disabled={demo}
                    onChange={(event) => setQuiet((previous) => ({ ...previous, start: event.target.value }))} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${quietId}-end`}>Until</Label>
                  <Input id={`${quietId}-end`} type="time" value={quiet.end} disabled={demo}
                    onChange={(event) => setQuiet((previous) => ({ ...previous, end: event.target.value }))} />
                </div>
              </div>
              {quietError && <p role="alert" className="notification-error">{quietError}</p>}
              <div className="notification-save">
                <Button variant="outline" onClick={() => void saveQuietTimes()}
                  disabled={demo || (quiet.start === own.quietStart && quiet.end === own.quietEnd)}>Save quiet hours</Button>
              </div>
            </>
          )}

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label id={`${quietId}-lock`}>Show details on the lock screen</Label>
              <p className="notification-section-lead">Off: a push says only “Show Tracker” and that something is waiting. Details stay in the app.</p>
            </div>
            <Switch checked={own.lockScreenDetails} disabled={demo} aria-labelledby={`${quietId}-lock`}
              onCheckedChange={(checked) => void save({ settings: fullSettings({ lockScreenDetails: checked }) })} />
          </div>
        </Card>
      </section>
    </div>
  )
}
