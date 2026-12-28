'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FieldError, Label, Switch } from '@/components/ui/form'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { featureIcon } from '@/components/ProfileTabs'
import { NativeSelect } from '@/components/ui/select'
import { featureVisible, type FeatureId } from '@/lib/features'
import { recordAppOffer } from '@/lib/notifications/app-offer'
import { deviceLabel, enablePush, readPushState } from '@/lib/notifications/push-client'
import { PUSH_COPY, type PushState } from '@/lib/notifications/push-support'

/*
 * The optional preference controls inside the welcome (FT-0328, DEC-694). Every control loads the member's
 * actual current value, shows it, and writes only when the member changes it or presses a button: opening, skipping, going
 * back and finishing a step never save anything. They use the same routes as Settings, so the saved value is the one
 * Settings shows afterwards; advanced choices (categories, quiet hours, lock-screen details) stay in Settings.
 */

type Lead = { id: string; label: string; summary: string }
type Loaded = { lead: string; leads: Lead[]; settings: Record<string, unknown>; demo: boolean }

/** The optional features (FT-0399), the same choice as Settings → Features. All are on until the member says otherwise, so passing by changes nothing. */
export function FeatureChoice() {
  const { features, choices, setVisible } = useFeatures()
  const [failed, setFailed] = useState<FeatureId | null>(null)
  const change = async (id: FeatureId, visible: boolean) => {
    setFailed(null)
    if (!await setVisible(id, visible)) setFailed(id)
  }
  return (
    <fieldset className="intro-features">
      <legend>What you use (optional)</legend>
      <ul>
        {features.map(({ id, label }) => {
          const Icon = featureIcon(id)
          return (
            <li key={id}>
              <Label htmlFor={`intro-feature-${id}`}><Icon aria-hidden="true" />{label}</Label>
              <Switch id={`intro-feature-${id}`} checked={featureVisible(choices, id)} onCheckedChange={(visible) => void change(id, visible)} />
            </li>
          )
        })}
      </ul>
      {failed && <FieldError>Your choice could not be saved. You can set it in Settings.</FieldError>}
      <p className="intro-preference-note">Off only hides it: nothing is deleted, and bucket list alerts pause. Change it any time in Settings → Features.</p>
    </fieldset>
  )
}

/** "When should we remind you?": the same setting as Settings → Notifications → Show reminders, with its current value. */
export function ReminderTimingChoice() {
  const id = useId()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/notifications/preferences', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.settings || !Array.isArray(data.reminderLeads)) throw new Error()
        setLoaded({ lead: data.settings.reminderLead, leads: data.reminderLeads, settings: data.settings, demo: data.demo === true })
        setState('ready')
      })
      .catch(() => { if (!controller.signal.aborted) setState('unavailable') })
    return () => controller.abort()
  }, [])

  const change = async (lead: string) => {
    if (!loaded || lead === loaded.lead) return
    const previous = loaded
    setLoaded({ ...loaded, lead })
    setSaving(true)
    setError('')
    try {
      const { quietEnabled, quietStart, quietEnd, timezone, lockScreenDetails } = loaded.settings as Record<string, unknown>
      const response = await fetch('/api/notifications/preferences', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { quietEnabled, quietStart, quietEnd, timezone, lockScreenDetails, reminderLead: lead } }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.settings) throw new Error()
      setLoaded({ lead: data.settings.reminderLead, leads: data.reminderLeads ?? loaded.leads, settings: data.settings, demo: loaded.demo })
    } catch {
      setLoaded(previous)
      setError('Your choice could not be saved. You can set it in Settings.')
    } finally {
      setSaving(false)
    }
  }

  if (state === 'unavailable') return null
  return (
    <div className="intro-preference">
      <Label htmlFor={`${id}-lead`}>Show reminders (optional)</Label>
      <NativeSelect id={`${id}-lead`} value={loaded?.lead ?? ''} disabled={state !== 'ready' || saving || loaded?.demo}
        onChange={(event) => void change(event.target.value)} aria-busy={state === 'loading'}>
        {loaded === null && <option value="">Loading…</option>}
        {loaded?.leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.id === 'off' ? lead.label : `${lead.label} (${lead.summary})`}</option>)}
      </NativeSelect>
      <p className="intro-preference-note" role={error ? 'alert' : undefined}>
        {error || 'Leave it as it is, or change it. More notification choices are in Settings.'}
      </p>
    </div>
  )
}

type PushInfo = { configured: boolean; publicKey: string | null; demo?: boolean }

/**
 * Notifications on this device, in step 2. A button asks the browser for permission, and only when pressed (iOS requires a tap).
 * Where they cannot work here it says why: on an iPhone or iPad they arrive only in the installed app.
 */
export function NotificationsHere() {
  const [info, setInfo] = useState<PushInfo | null>(null)
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/notifications/push', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data = await response.json() as PushInfo
      setInfo(data)
      const next = (await readPushState(data.configured)).state
      setState(next)
      if (next === 'ready') recordAppOffer() // offered here in the installed app, so Home does not offer it again
    } catch {
      setState('unavailable')
    }
  }, [])
  useEffect(() => { queueMicrotask(() => { void load() }) }, [load])

  const turnOn = async () => {
    if (!info?.publicKey) return
    setBusy(true)
    setMessage('')
    const result = await enablePush(info.publicKey, deviceLabel())
    setBusy(false)
    if (!result.ok) setMessage(result.reason === 'denied' ? PUSH_COPY.denied.title : (result.message ?? 'Notifications could not be turned on for this device.'))
    await load()
  }

  if (!state || info?.demo) return null
  const text = state === 'ios_install'
    ? 'On iPhone and iPad they arrive in the installed app. You can add it to your Home Screen any time from Settings → This app.'
    : state === 'unavailable' || state === 'unsupported' ? 'Not available in this browser. Your Notifications inside Show Tracker work as usual.'
    : state === 'ready' ? 'Reminders before a show, and word when its time or venue changes. Your device asks you to allow them.'
    : state === 'denied' ? PUSH_COPY.denied.detail
    : 'On for this device. Settings → Notifications has every choice.'
  return (
    <div className="intro-card" role="group" aria-label="Notifications on this device">
      <div className="intro-card-head">
        <p className="intro-preference-title"><Bell aria-hidden="true" />Notifications</p>
        {state === 'ready' && <Button type="button" variant="outline" size="sm" onClick={turnOn} disabled={busy}>Turn on<span className="sr-only"> notifications</span></Button>}
      </div>
      <p className="intro-preference-note" role="status">{text}</p>
      {message && <p className="intro-preference-note" role="alert">{message}</p>}
    </div>
  )
}
