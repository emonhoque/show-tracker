'use client'

// Adds or corrects a presale on a show page (FT-0314). The start is typed as a wall-clock time in an explicit time zone
// that the member picks; the server turns that pair into the instant, so the result never depends on the device zone.
// A shareable code is only for a code the whole group may see (it is posted to Discord), and needs a confirmation.

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { MenuSelect, NativeSelect } from '@/components/ui/select'
import {
  PRESALE_MIN_LEAD_MINUTES, PRESALE_PROVIDER_MAX, PRESALE_REMINDER_LEAD_MINUTES, PRESALE_TYPES, PRESALE_TYPE_LABELS,
  defaultPresaleZone, presaleLocalValue, presaleZoneChoices, type PresaleType, type ShowPresale,
} from '@/lib/presales'

interface PresaleDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  /** The presale being corrected; omit to add one. */
  presale?: ShowPresale | null
  onSaved: () => void
}

export function PresaleDialog(props: PresaleDialogProps) {
  // Remounts the form when it opens for a different presale, so no state is copied in an effect.
  return <PresaleForm key={`${props.open}-${props.presale?.id ?? 'new'}`} {...props} />
}

function PresaleForm({ open, onOpenChange, showId, presale, onSaved }: PresaleDialogProps) {
  const [type, setType] = useState<PresaleType>(presale?.presale_type ?? 'fan_club')
  const [provider, setProvider] = useState(presale?.provider ?? '')
  const [timeZone, setTimeZone] = useState(presale?.time_zone ?? defaultPresaleZone())
  const [startsLocal, setStartsLocal] = useState(presale ? presaleLocalValue(presale.starts_at, presale.time_zone) : '')
  const [link, setLink] = useState(presale?.link ?? '')
  const [code, setCode] = useState(presale?.shareable_code ?? '')
  const [shareable, setShareable] = useState(Boolean(presale?.shareable_code))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!provider.trim()) return setError('Enter the provider, for example Ticketmaster.')
    if (!startsLocal) return setError('Enter the date and time the presale starts.')
    if (code.trim() && !shareable) return setError('Confirm that the code is safe to share with the group, or clear it.')

    setSaving(true)
    try {
      const response = await fetch(presale ? `/api/shows/${showId}/presales/${presale.id}` : `/api/shows/${showId}/presales`, {
        method: presale ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type, startsLocal, timeZone, provider, link: link.trim() || null, code: code.trim() || null,
          codeIsShareable: code.trim() ? shareable : undefined,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Could not save the presale')
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{presale ? 'Edit presale' : 'Add a presale'}</DialogTitle>
          <DialogDescription>
            The group is reminded in Discord {PRESALE_REMINDER_LEAD_MINUTES} minutes before it starts. Changing the time moves that reminder; it is never sent twice.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <DialogBody>
            <Field label="Type" required>
              <NativeSelect value={type} onChange={(event) => setType(event.target.value as PresaleType)}>
                {PRESALE_TYPES.map((value) => <option key={value} value={value}>{PRESALE_TYPE_LABELS[value]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Provider" required description="For example Ticketmaster or the venue box office.">
              <Input value={provider} maxLength={PRESALE_PROVIDER_MAX} onChange={(event) => setProvider(event.target.value)} required />
            </Field>
            <Field label="Starts" required description={`At least ${PRESALE_MIN_LEAD_MINUTES} minutes from now, in the time zone below.`}>
              <Input type="datetime-local" value={startsLocal} onChange={(event) => setStartsLocal(event.target.value)} required />
            </Field>
            <Field label="Time zone" required>
              <MenuSelect value={timeZone} onValueChange={setTimeZone} groups={[{ options: presaleZoneChoices(timeZone).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })) }]} />
            </Field>
            <Field label="Link" description="Optional. The sale page, https only.">
              <Input type="url" inputMode="url" value={link} maxLength={500} placeholder="https://" onChange={(event) => setLink(event.target.value)} />
            </Field>
            <Field label="Shareable code" description="Optional. Shown to every member and posted to Discord.">
              <Input value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" spellCheck={false}
                onChange={(event) => { setCode(event.target.value); if (!event.target.value.trim()) setShareable(false) }} />
            </Field>
            {code.trim() !== '' && (
              <CheckboxField checked={shareable} onChange={(event) => setShareable(event.target.checked)}
                label="This code is safe to share with the whole group"
                description="Never enter a personal or single-use code." />
            )}
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>{saving ? 'Saving…' : presale ? 'Save presale' : 'Add presale'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
