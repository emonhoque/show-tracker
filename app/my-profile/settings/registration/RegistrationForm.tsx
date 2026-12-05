'use client'

import { useRef, useState, useTransition, type SubmitEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { registrationModeSchema, registrationModes, type RegistrationSettings } from '@/lib/auth/registration'
import { saveRegistrationMode } from './actions'
import { formatAdminTimestamp } from '@/lib/admin-time'

export function RegistrationForm({ initial }: { initial: RegistrationSettings }) {
  const router = useRouter()
  const [current, setCurrent] = useState(initial)
  const [selected, setSelected] = useState(initial.mode)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [status, setStatus] = useState('')
  const select = useRef<HTMLSelectElement>(null)

  function save(confirmedOpen: boolean) {
    setError('')
    setStatus('')
    startTransition(async () => {
      const result = await saveRegistrationMode({ mode: selected, revision: current.revision, confirmedOpen })
      if (result.error) {
        setError(result.error)
        if (result.stale) {
          setStale(true)
          setConfirming(false)
        }
        return
      }
      if (!result.settings) return
      setCurrent(result.settings)
      setSelected(result.settings.mode)
      setStatus('Registration settings saved.')
      setConfirming(false)
    })
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selected === current.mode || pending || stale) return
    if (selected === 'open') {
      setError('')
      setConfirming(true)
    } else {
      save(false)
    }
  }

  return (
    <Card className="max-w-xl gap-5 p-4 sm:p-6">
      <div className="space-y-1 border-b border-border pb-4">
        <h2 className="font-semibold">Current mode · {registrationModes[current.mode].label}</h2>
        <p className="text-sm text-muted-foreground">
          Last modified <time dateTime={current.updated_at}>{formatAdminTimestamp(current.updated_at)}</time>
          {' by '}{current.changed_by_name ?? 'the initial configuration'}
        </p>
      </div>
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Registration mode">
          <NativeSelect ref={select} value={selected} disabled={pending} onChange={(event) => {
            setSelected(registrationModeSchema.parse(event.target.value))
            setError('')
            setStatus('')
          }}>
            {registrationModeSchema.options.map((mode) => (
              <option key={mode} value={mode}>{registrationModes[mode].label}</option>
            ))}
          </NativeSelect>
        </Field>
        <dl className="grid gap-3 text-sm">
          {registrationModeSchema.options.map((mode) => (
            <div key={mode}>
              <dt className="font-semibold">{registrationModes[mode].label}</dt>
              <dd className="text-muted-foreground">{registrationModes[mode].description}</dd>
            </div>
          ))}
        </dl>
        {error && !confirming && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={selected === current.mode || stale} loading={pending} className="max-sm:w-full">
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
          {stale && <Button type="button" variant="outline" onClick={() => router.refresh()}>Reload settings</Button>}
        </div>
        <p className={status ? 'text-sm text-muted-foreground' : 'sr-only'} role="status">{status}</p>
      </form>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (pending) return
          setConfirming(open)
          setError('')
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          select.current?.focus()
        }}
        title="Enable open registration?"
        description="Anyone with a verified email address will be able to join Show Tracker without an invitation."
        confirmLabel="Enable open registration"
        loadingLabel="Saving…"
        tone="default"
        loading={pending}
        error={confirming ? error : undefined}
        onConfirm={() => save(true)}
      />
    </Card>
  )
}
