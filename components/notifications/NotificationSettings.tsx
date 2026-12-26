'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label, Switch } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { PushPreview } from '@/components/settings/SettingsPreviews'
import { useToast } from '@/components/ui/toast'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { shownCategories } from '@/lib/features'
import { FESTIVAL_LEAD_CHOICES, type ReminderLead } from '@/lib/notifications/categories'
import { createChoiceSaves, type SaveResult } from '@/lib/notifications/choice-saves'
import { PUSH_COPY, type PushState } from '@/lib/notifications/push-support'
import { selfTestMessage } from '@/lib/notifications/self-test-message'
import { Disclosure } from '@/components/ui/disclosure'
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
  settings: { quietEnabled: boolean; quietStart: string; quietEnd: string; timezone: string; reminderLead: ReminderLead; lockScreenDetails: boolean; festivalLeadMinutes?: number }
  reminderLeads: { id: ReminderLead; label: string; summary: string }[]
  demo?: boolean
  /** Whether the scheduled notifications run (availability.ts). */
  scheduled?: boolean
}
interface Device { id: string; label: string | null; digest: string; createdAt: string; lastSuccessAt: string | null }
interface PushInfo { configured: boolean; publicKey: string | null; devices: Device[]; demo?: boolean }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null)

async function sendChoices(body: unknown): Promise<SaveResult<Choices>> {
  const response = await fetch('/api/notifications/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const payload = await response.json().catch(() => ({})) as Choices & { error?: string }
  return response.ok ? { value: payload } : { error: payload.error ?? 'Your choices could not be saved.' }
}

const fullSettings = (own: Choices['settings']) => ({
  quietEnabled: own.quietEnabled, quietStart: own.quietStart, quietEnd: own.quietEnd, timezone: own.timezone,
  reminderLead: own.reminderLead, lockScreenDetails: own.lockScreenDetails, festivalLeadMinutes: own.festivalLeadMinutes,
})

export function NotificationSettings() {
  const { showToast } = useToast()
  const say = (title: string, type: 'success' | 'error' = 'success') => showToast({ title, type })
  const quietId = useId()
  const [choices, setChoices] = useState<Choices | null>(null)
  const { choices: features } = useFeatures()
  const [push, setPush] = useState<PushInfo | null>(null)
  const [state, setState] = useState<{ state: PushState; digest: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [quiet, setQuiet] = useState({ start: '22:00', end: '08:00' })
  const [quietError, setQuietError] = useState<string | null>(null)

  const [saves] = useState(() => createChoiceSaves<Choices>({ send: sendChoices, show: setChoices }))

  const load = useCallback(async () => {
    try {
      const [preferences, devices] = await Promise.all([fetch('/api/notifications/preferences'), fetch('/api/notifications/push')])
      if (!preferences.ok || !devices.ok) throw new Error('load')
      const nextChoices = await preferences.json() as Choices
      const nextPush = await devices.json() as PushInfo
      saves.loaded(nextChoices)
      setPush(nextPush)
      setQuiet({ start: nextChoices.settings.quietStart, end: nextChoices.settings.quietEnd })
      setState(await readPushState(nextPush.configured))
      setError(null)
    } catch {
      setError('Your notification settings could not be loaded.')
    }
  }, [saves])

  useEffect(() => { queueMicrotask(() => { void load() }) }, [load])

  async function save(change: Parameters<typeof saves.save>[0]) {
    const problem = await saves.save(change)
    if (problem) say(problem, 'error')
    return problem === null
  }

  const changeCategory = (id: string, change: Partial<Pick<CategoryChoice, 'inApp' | 'push'>>) => void save((current) => {
    const categories = current.categories.map((category) => category.id === id ? { ...category, ...change } : category)
    const own = categories.find((category) => category.id === id)
    return { next: { ...current, categories }, body: { categories: own ? [{ id, inApp: own.inApp, push: own.push }] : [] } }
  })

  const changeSettings = (change: Partial<Choices['settings']>) => save((current) => {
    const settings = { ...current.settings, ...change }
    return { next: { ...current, settings }, body: { settings: fullSettings(settings) } }
  })

  async function saveQuietTimes() {
    if (!choices) return
    if (quiet.start === quiet.end) { setQuietError('Quiet hours need different start and end times.'); return }
    setQuietError(null)
    if (await changeSettings({ quietStart: quiet.start, quietEnd: quiet.end })) say('Quiet hours saved.')
  }

  /** One device action at a time. Without a connection it says so and gives the buttons back. */
  async function onDevice(action: () => Promise<void>) {
    setBusy(true)
    try { await action() }
    catch { say('That did not work. Check your connection and try again.', 'error') }
    finally { setBusy(false) }
  }

  const turnOn = () => onDevice(async () => {
    if (!push?.publicKey) return
    const result = await enablePush(push.publicKey, deviceLabel())
    if (!result.ok) {
      say(result.reason === 'denied' ? PUSH_COPY.denied.title : (result.message ?? 'Notifications could not be turned on for this device.'), 'error')
    } else {
      say('Notifications are on for this device.')
    }
    await load()
  })

  const turnOff = () => onDevice(async () => {
    await forgetThisDevice()
    say('Notifications are off for this device.')
    await load()
  })

  const removeDevice = (device: Device) => onDevice(async () => {
    const response = await fetch('/api/notifications/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: device.id }) })
    if (response.ok) say(`${device.label ?? 'The device'} no longer gets notifications.`)
    else say('That device could not be removed.', 'error')
    await load()
  })

  const sendTest = () => onDevice(async () => {
    const response = await fetch('/api/notifications/push/test', { method: 'POST' })
    const payload = await response.json().catch(() => ({})) as { error?: string } & Parameters<typeof selfTestMessage>[0]
    if (!response.ok) { say(payload.error ?? 'The test could not be sent.', 'error'); return }
    const outcome = selfTestMessage(payload)
    say(outcome.text, outcome.tone)
    // A device the push service dropped is gone from the list too.
    if (payload.removed) await load()
  })

  if (error) return <ErrorState title="Notifications" description={error} onRetry={() => { setError(null); void load() }} />
  if (!choices || !push || !state) return <div aria-busy="true"><Skeleton className="h-40 w-full" /></div>

  const demo = choices.demo === true
  const copy = PUSH_COPY[state.state]
  const own = choices.settings
  const deviceCount = push.devices.length

  return (
    <div className="notification-settings">
      <PushPreview on={!demo && state.state === 'enabled'} details={own.lockScreenDetails} />
      <section className="notification-section" aria-labelledby="notification-categories-heading">
        <h3 id="notification-categories-heading" className="notification-section-title">What you hear about</h3>
        <p className="notification-section-lead">“In the app” adds it to your Notification Center. “Push” also sends it to your devices.</p>
        <Card className="notification-card">
          <div className="notification-category-head" aria-hidden="true"><span>Category</span><span>In the app</span><span>Push</span></div>
          <ul className="notification-categories">
            {shownCategories(choices.categories, features).map((category) => (
              <li key={category.id} className="notification-category-row">
                <div>
                  <p className="notification-category-name">{category.label}</p>
                  <p className="notification-category-description">{category.description}</p>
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

      <section className="notification-section" aria-labelledby="notification-push-heading">
        <h3 id="notification-push-heading" className="notification-section-title">Push on this device</h3>
        <Card className="notification-card">
          <div className="notification-push-state" role="status">
            <h4>{demo ? 'Push is not available in the demo' : copy.title}</h4>
            <p>{demo ? 'The demo does not send notifications. You can look around the Notification Center.' : copy.detail}</p>
          </div>
          {!demo && (state.state === 'ready' || state.state === 'enabled') && (
            <div className="notification-push-actions">
              {state.state === 'ready' && <Button onClick={turnOn} disabled={busy}>Turn on for this device</Button>}
              {state.state === 'enabled' && (
                <>
                  <Button variant="outline" aria-disabled={busy || undefined} onClick={() => { if (!busy) void sendTest() }}>Send a test</Button>
                  <Button variant="ghost" onClick={turnOff} disabled={busy}>Turn off for this device</Button>
                </>
              )}
            </div>
          )}
        </Card>

        {deviceCount > 0 && (
          <Disclosure title="Your devices" summary={`${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'} signed up for push`}>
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
          </Disclosure>
        )}
      </section>

      <section className="notification-section" aria-labelledby="notification-timing-heading">
        <h3 id="notification-timing-heading" className="notification-section-title">Reminders and quiet hours</h3>
        <Card className="notification-card">
          <div className="grid gap-1.5">
            <Label htmlFor={`${quietId}-lead`}>Show reminders</Label>
            <NativeSelect id={`${quietId}-lead`} value={own.reminderLead} disabled={demo}
              onChange={(event) => void changeSettings({ reminderLead: event.target.value as ReminderLead })}>
              {choices.reminderLeads.map((lead) => <option key={lead.id} value={lead.id}>{lead.id === 'off' ? lead.label : `${lead.label} (${lead.summary})`}</option>)}
            </NativeSelect>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${quietId}-festival`}>Festival stage changes</Label>
            <NativeSelect id={`${quietId}-festival`} value={String(own.festivalLeadMinutes ?? 15)} disabled={demo}
              onChange={(event) => void changeSettings({ festivalLeadMinutes: Number(event.target.value) })}>
              {FESTIVAL_LEAD_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes before the set</option>)}
            </NativeSelect>
            <p className="notification-section-lead">When your next planned set is on a different stage than the one before it. Turn the &ldquo;Festival sets&rdquo; notifications off above for none.</p>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label id={`${quietId}-quiet`}>Quiet hours for push</Label>
              <p className="notification-section-lead">Push waits until quiet hours end ({own.timezone.replace(/_/g, ' ')} time). A show starting within a few hours still reaches you. Your Notification Center is never held back.</p>
            </div>
            <Switch checked={own.quietEnabled} disabled={demo} aria-labelledby={`${quietId}-quiet`}
              onCheckedChange={(checked) => void changeSettings({ quietEnabled: checked })} />
          </div>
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
              <p className="notification-section-lead">Off: a push only says “Show Tracker” and that something is waiting.</p>
            </div>
            <Switch checked={own.lockScreenDetails} disabled={demo} aria-labelledby={`${quietId}-lock`}
              onCheckedChange={(checked) => void changeSettings({ lockScreenDetails: checked })} />
          </div>
        </Card>
      </section>
    </div>
  )
}
