'use client'

// Journal settings (DEC-995, DEC-999): whether members have the Journal, a preview for the administrator alone, the limits of its photo store and how
// full that is. Totals only: nothing here tells of a member, a card or a picture. Off, every card and photo is kept.
import { useEffect, useState, type FormEvent } from 'react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { JournalStatus, JournalStore } from '@/app/api/admin/journal/route'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'

type Setting = 'enabled' | 'preview'
const SAID: Record<Setting, Record<'on' | 'off', { title: string; description: string }>> = {
  enabled: {
    on: { title: 'Journal is on', description: 'Members have it now. Each can hide it for themselves.' },
    off: { title: 'Journal is off', description: 'Hidden from members. Their cards and photos are kept.' },
  },
  preview: {
    on: { title: 'Preview is on', description: 'In this browser you have the Journal; members do not.' },
    off: { title: 'Preview is off', description: 'You see the app as members do.' },
  },
}
const FAILED = 'Something went wrong. Try again.'

const mb = (bytes: number) => (bytes / 1048576).toLocaleString('en-US', { maximumFractionDigits: bytes < 10 * 1048576 ? 1 : 0 })
const files = (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'file' : 'files'}`

const patch = async (body: object) => {
  const response = await fetch('/api/admin/journal', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({})) as { error?: string; store?: JournalStore }
  if (!response.ok) throw new Error(data.error ?? FAILED)
  return data
}

export function JournalAdmin() {
  const [status, setStatus] = useState<JournalStatus | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    fetch('/api/admin/journal', { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: JournalStatus | null) => { if (!request.signal.aborted) setStatus(data?.store ? data : 'failed') })
      .catch(() => { if (!request.signal.aborted) setStatus('failed') })
    return () => request.abort()
  }, [attempt])
  return (
    <AdminWorkspaceLayout section="journal" title="Journal" description="Private cards members make for the shows they went to. You see totals here, never a card or a photo.">
      <div className="admin-directory-page">
        {status === null ? <AdminRecordsLoading label="Loading the Journal’s settings" />
          : status === 'failed' ? <ErrorState title="Could not read the Journal’s settings" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />
            : <>
              <Switches status={status} onChange={setStatus} />
              <Store store={status.store} />
              <Limits store={status.store} onSaved={(store) => setStatus({ ...status, store })} />
              <Tidying {...status.store.tidying} />
            </>}
      </div>
    </AdminWorkspaceLayout>
  )
}

function Switches({ status, onChange }: { status: JournalStatus; onChange: (status: JournalStatus) => void }) {
  const { showToast } = useToast()
  const [busy, setBusy] = useState<Setting | null>(null)
  const [error, setError] = useState('')
  const { enabled, preview } = status
  // The switch moves at once and goes back if the change is refused.
  const change = async (setting: Setting, next: boolean) => {
    if (busy) return
    setBusy(setting)
    setError('')
    onChange({ ...status, [setting]: next })
    try {
      await patch({ [setting]: next })
      showToast({ ...SAID[setting][next ? 'on' : 'off'], type: 'success', duration: 5000 })
    } catch (caught) {
      onChange({ ...status, [setting]: !next })
      setError(failureText(caught, FAILED))
    } finally { setBusy(null) }
  }
  const row = (setting: Setting, title: string, text: string, on: boolean) => (
    <IdentityRow
      title={<span id={`journal-${setting}`}>{title}</span>}
      meta={<span id={`journal-${setting}-state`}>{text}</span>}
      // aria-disabled, not disabled: a disabled button would drop the keyboard focus while the change is saved. The ::after makes it a 44px target.
      actions={(
        <Switch checked={on} onCheckedChange={(next) => void change(setting, next)} aria-disabled={busy !== null} aria-busy={busy === setting}
          aria-labelledby={`journal-${setting}`} aria-describedby={`journal-${setting}-state`}
          className="after:absolute after:-inset-[11px] aria-disabled:cursor-progress aria-disabled:opacity-50" />
      )}
    />
  )
  return (
    <>
      <IdentityList className="admin-directory">
        {enabled === null
          ? <IdentityRow title="Available to members" meta={<span role="status">The setting could not be read. Apply the latest database update, then reload.</span>} />
          : row('enabled', 'Available to members', enabled ? 'On. Members have a Journal in their Profile and can hide it.' : 'Off. Members see nothing of it. Cards and photos are kept.', enabled)}
        {enabled === false && row('preview', 'Preview for me', preview ? 'On. In this browser you have a Journal after the next page load; members do not.' : 'Off. You see the app as members do.', preview)}
      </IdentityList>
      {error && <p role="alert" className="settings-error">{error}</p>}
    </>
  )
}

const TONE = { free: 'primary', notice: 'warning', stopped: 'danger' } as const

function Store({ store }: { store: JournalStore }) {
  const { used, store_mb, state, notice_percent, stop_percent } = store
  const percent = Math.round((used / 1048576 / store_mb) * 100)
  return (
    <section className="grid gap-2" aria-labelledby="journal-store">
      <h3 id="journal-store" className="admin-section-title">Photo storage</h3>
      <p className="tabular-nums"><strong>{mb(used)} MB</strong> of {store_mb.toLocaleString('en-US')} MB, {percent} percent</p>
      <ProgressBar value={used / 1048576} max={store_mb} tone={TONE[state]} decorative />
      {state === 'free' && <p className="admin-card-lede">All members together. You get a notice here at {notice_percent} percent. At {stop_percent} percent nobody can add photos.</p>}
      {state === 'notice' && <Alert tone="warning">More than {notice_percent} percent is used. At {stop_percent} percent nobody can add photos; saved cards can still be changed.</Alert>}
      {state === 'stopped' && <Alert tone="danger">Nobody can add photos now. Saved cards can still be opened, changed and saved. Raise the size below only if your storage plan has the room.</Alert>}
    </section>
  )
}

function Limits({ store, onSaved }: { store: JournalStore; onSaved: (store: JournalStore) => void }) {
  const { showToast } = useToast()
  const [member, setMember] = useState(String(store.member_mb)), [total, setTotal] = useState(String(store.store_mb))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const whole = (text: string, low: number, high: number) => { const value = Number(text); return Number.isInteger(value) && value >= low && value <= high ? value : null }
  const memberMb = whole(member, 1, 1000), storeMb = whole(total, 100, 1_000_000)
  const changed = memberMb !== store.member_mb || storeMb !== store.store_mb
  useUnsavedWork(changed)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || memberMb === null || storeMb === null || !changed) return
    setSaving(true)
    setError('')
    try {
      const { store: saved } = await patch({ member_mb: memberMb, store_mb: storeMb })
      if (saved) onSaved(saved)
      showToast({ title: 'Limits saved', description: 'They apply now. Nothing was deleted.', type: 'success', duration: 5000 })
    } catch (caught) { setError(failureText(caught, FAILED)) } finally { setSaving(false) }
  }
  return (
    <form className="grid max-w-md gap-3" onSubmit={(event) => void save(event)} noValidate aria-labelledby="journal-limits">
      <h3 id="journal-limits" className="admin-section-title">Limits</h3>
      <Field label="For each member (MB)" description="250 MB hold about 600 photos. Lowering it deletes nothing: a member above it keeps every card and can change them." error={memberMb === null ? 'Choose a whole number from 1 to 1,000.' : undefined}>
        <Input type="number" inputMode="numeric" min={1} max={1000} step={1} value={member} onChange={(event) => setMember(event.target.value)} />
      </Field>
      <Field label="For everybody together (MB)" description="What your storage plan has room for. The free Supabase plan has 1,000 MB." error={storeMb === null ? 'Choose a whole number from 100 to 1,000,000.' : undefined}>
        <Input type="number" inputMode="numeric" min={100} max={1_000_000} step={1} value={total} onChange={(event) => setTotal(event.target.value)} />
      </Field>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <div><Button type="submit" variant="outline" loading={saving} disabled={!changed || memberMb === null || storeMb === null}>Save limits</Button></div>
    </form>
  )
}

function Tidying({ waiting_files, waiting_bytes, late_files, last_run, last_deleted, last_failures, stray_files }: JournalStore['tidying']) {
  return (
    <section className="grid gap-2" aria-labelledby="journal-tidying">
      <h3 id="journal-tidying" className="admin-section-title">Deleted photos</h3>
      <p className="admin-card-lede">A photo taken off a card, or deleted with it, leaves the storage a day later, by itself.</p>
      <dl className="venue-guides-counts">
        {([
          ['Waiting', waiting_files ? `${files(waiting_files)}, ${mb(waiting_bytes)} MB` : 'None'],
          ['Last run', last_run ? formatAdminTimestamp(last_run) : 'Not yet'],
          ...(last_run ? [['Deleted then', files(last_deleted)]] : []),
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {(last_failures > 0 || late_files > 0) && <Alert tone="warning">{files(Math.max(last_failures, late_files))} could not be deleted in time. The next daily run tries again.</Alert>}
      {stray_files > 0 && <Alert tone="info">{files(stray_files)} in the storage belong to no card. They are left alone.</Alert>}
    </section>
  )
}
