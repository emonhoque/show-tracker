'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { AttendanceNameSettings } from '@/components/AttendanceNameSettings'
import { ExpenseVisibilitySettings } from '@/components/ExpenseVisibilitySettings'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { deviceLabel, enablePush, readPushState } from '@/lib/notifications/push-client'
import { PUSH_COPY, type PushState } from '@/lib/notifications/push-support'

/*
 * The optional preference controls inside the welcome introduction (FT-0328, DEC-694). Every control loads the member's
 * actual current value, shows it, and writes only when the member changes it or presses a button: opening, skipping, going
 * back and finishing a step never save anything. They use the same routes as Settings, so the saved value is the one
 * Settings shows afterwards; advanced choices (categories, quiet hours, lock-screen details) stay in Settings.
 */

type Lead = { id: string; label: string; summary: string }
type Loaded = { lead: string; leads: Lead[]; settings: Record<string, unknown>; demo: boolean }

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
        {loaded?.leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.label} ({lead.summary})</option>)}
      </NativeSelect>
      <p className="intro-preference-note" role={error ? 'alert' : undefined}>
        {error || 'Leave it as it is, or change it. More notification choices are in Settings.'}
      </p>
    </div>
  )
}

/** Your name outside Show Tracker and spending visibility: the Settings → Privacy controls, unchanged, each saving only when picked. */
export function PrivacyChoices() {
  return (
    <div className="intro-preference intro-privacy">
      <p className="intro-preference-note">Optional. Your current choices are shown; nothing changes unless you pick one.</p>
      <ExpenseVisibilitySettings />
      <AttendanceNameSettings />
    </div>
  )
}

type PushInfo = { configured: boolean; publicKey: string | null; demo?: boolean }

/**
 * Push notifications on this device, for the last step. A button asks the browser for permission, and only when pressed (iOS
 * requires a tap). Where push cannot work here it says why or says nothing: an iPhone browser tab is told to install first
 * (the install block sits above it), and a browser or server without push shows nothing.
 */
export function PushActivation() {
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
      setState((await readPushState(data.configured)).state)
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
  if (state === 'unavailable' || state === 'unsupported') {
    return (
      <div className="intro-preference intro-push" role="group" aria-label="Notifications on this device">
        <p className="intro-preference-title">Notifications</p>
        <p className="intro-preference-note">This browser or device cannot receive them here. On a phone, open Show Tracker from its Home Screen icon and turn them on in Settings → Notifications; they are optional and only work after you ask for them.</p>
      </div>
    )
  }
  return (
    <div className="intro-preference intro-push" role="group" aria-label="Notifications on this device">
      <p className="intro-preference-title">{state === 'ios_install' ? 'Notifications on iPhone and iPad' : PUSH_COPY[state].title}</p>
      <p className="intro-preference-note">
        {state === 'ios_install'
          ? 'They work only in the installed app. Install Show Tracker above, open it from your Home Screen, then turn notifications on in Settings → Notifications.'
          : state === 'ready' ? 'Optional. Turn them on to get the categories you chose, even when Show Tracker is closed.' : PUSH_COPY[state].detail}
      </p>
      {state === 'ready' && <Button type="button" variant="outline" onClick={turnOn} disabled={busy}>Turn on notifications</Button>}
      {message && <p className="intro-preference-note" role="alert">{message}</p>}
    </div>
  )
}
