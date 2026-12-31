'use client'

// Studio's configuration (DEC-995, DEC-999; one page for Studio and the Journal since V2.3.6): the limits of the photo store of the Journal cards, how full it is and what
// waits to be deleted. Who has Studio and what is in it is set in Access Management. Totals only: nothing here tells of a member, a card or a picture.
import { useEffect, useState, type FormEvent } from 'react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { TRY_AGAIN } from '@/components/admin/access'
import { AvailableTo } from '@/components/admin/AvailableTo'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { JournalStatus, JournalStore } from '@/app/api/admin/journal/route'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'

const mb = (bytes: number) => (bytes / 1048576).toLocaleString('en-US', { maximumFractionDigits: bytes < 10 * 1048576 ? 1 : 0 })
const files = (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'file' : 'files'}`

const patch = async (body: object) => {
  const response = await fetch('/api/admin/journal', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({})) as { error?: string; store?: JournalStore }
  if (!response.ok) throw new Error(data.error ?? TRY_AGAIN)
  return data
}

export function StudioAdmin() {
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
    <AdminWorkspaceLayout section="studio" title="Studio" description="Photo storage and limits for Journal cards.">
      <div className="admin-directory-page">
        {status === null ? <AdminRecordsLoading label="Loading Studio settings" />
          : status === 'failed' ? <ErrorState title="Could not load Studio settings" description="Check your connection and try again." onRetry={() => { setStatus(null); setAttempt((value) => value + 1) }} />
            : <>
              <AvailableTo feature="studio" available={status.available} />
              <Store store={status.store} />
              <Limits store={status.store} onSaved={(store) => setStatus({ ...status, store })} />
              <Tidying {...status.store.tidying} />
            </>}
      </div>
    </AdminWorkspaceLayout>
  )
}

const TONE = { free: 'primary', notice: 'warning', stopped: 'danger' } as const

function Store({ store }: { store: JournalStore }) {
  const { used, store_mb, state, notice_percent, stop_percent } = store
  return (
    <section className="grid gap-2" aria-labelledby="studio-store">
      <div className="studio-storage-head">
        <h3 id="studio-store" className="admin-section-title">Photo storage</h3>
        <p>{mb(used)} MB of {store_mb.toLocaleString('en-US')} MB used</p>
      </div>
      <ProgressBar value={used / 1048576} max={store_mb} tone={TONE[state]} decorative />
      {state === 'free' && <p className="admin-card-lede">A warning appears here at {notice_percent}%. Uploads pause at {stop_percent}%.</p>}
      {state === 'notice' && <Alert tone="warning">More than {notice_percent}% is used. Uploads pause at {stop_percent}%. Existing cards can still be edited.</Alert>}
      {state === 'stopped' && <Alert tone="danger">Uploads are paused. Existing cards can still be opened and edited. Raise the total limit only if your storage plan has room.</Alert>}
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
      showToast({ title: 'Limits saved', type: 'success', duration: 4000 })
    } catch (caught) { setError(failureText(caught, TRY_AGAIN)) } finally { setSaving(false) }
  }
  return (
    <form className="grid gap-3" onSubmit={(event) => void save(event)} noValidate aria-labelledby="studio-limits">
      <h3 id="studio-limits" className="admin-section-title">Limits</h3>
      <div className="studio-limits">
      <Field label="Per member (MB)" description={memberMb === null ? undefined : `About ${(Math.round(memberMb * 2.4 / 10) * 10 || Math.round(memberMb * 2.4)).toLocaleString('en-US')} photos`} error={memberMb === null ? 'Enter a whole number from 1 to 1,000.' : undefined}>
        <Input type="number" inputMode="numeric" min={1} max={1000} step={1} value={member} onChange={(event) => setMember(event.target.value)} />
      </Field>
      <Field label="Total (MB)" description="The free Supabase plan includes 1,000 MB" error={storeMb === null ? 'Enter a whole number from 100 to 1,000,000.' : undefined}>
        <Input type="number" inputMode="numeric" min={100} max={1_000_000} step={1} value={total} onChange={(event) => setTotal(event.target.value)} />
      </Field>
      </div>
      <p className="admin-card-lede">Lowering a limit doesn’t delete existing photos.</p>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <div><Button type="submit" variant="outline" loading={saving} disabled={!changed || memberMb === null || storeMb === null}>Save limits</Button></div>
    </form>
  )
}

function Tidying({ waiting_files, waiting_bytes, late_files, last_run, last_deleted, last_failures, stray_files }: JournalStore['tidying']) {
  return (
    <section className="grid gap-2" aria-labelledby="studio-tidying">
      <h3 id="studio-tidying" className="admin-section-title">Photo cleanup</h3>
      <dl className="studio-facts">
        {([
          ['Waiting to be deleted', waiting_files ? `${files(waiting_files)}, ${mb(waiting_bytes)} MB` : 'None'],
          ['Last cleanup', last_run ? formatAdminTimestamp(last_run) : 'Not run yet'],
          ...(last_run ? [['Deleted in last cleanup', files(last_deleted)]] : []),
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="admin-card-lede">Removed photos are deleted from storage after one day.</p>
      {(last_failures > 0 || late_files > 0) && <Alert tone="warning">{files(Math.max(last_failures, late_files))} could not be deleted. The next daily cleanup will try again.</Alert>}
      {stray_files > 0 && <Alert tone="info">{files(stray_files)} in storage don’t belong to any card. They are not deleted automatically.</Alert>}
    </section>
  )
}
