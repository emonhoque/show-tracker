'use client'

// The presale fields, shared by the presale dialog on a show's page (FT-0314) and the "Presale" section of the show form.
// Whichever form holds them keeps the draft. The dialog saves through savePresaleDraft; the show form sends the presale with the show.
import { CheckboxField, Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { fetchNew } from '@/lib/create-once'
import { MenuSelect, NativeSelect } from '@/components/ui/select'
import {
  PRESALE_MIN_LEAD_MINUTES, PRESALE_PROVIDER_MAX, PRESALE_TYPES, PRESALE_TYPE_LABELS,
  presaleZoneChoices, type PresaleType,
} from '@/lib/presales'
import { emptyPresaleDraft, presaleDraftEntered, presaleDraftError, presaleRequest, type PresaleDraft } from '@/lib/presale-draft'

export { emptyPresaleDraft, presaleDraftEntered, presaleDraftError, type PresaleDraft }

/**
 * Saves a draft as a new presale on `showId`, or corrects one: its id, and the draft its form opened with, so that only what was changed
 * here is changed. Throws an Error with the server's message.
 */
export async function savePresaleDraft(showId: string, draft: PresaleDraft, existing?: { id: string; opened: PresaleDraft }): Promise<void> {
  const presaleId = existing?.id
  const response = await (presaleId ? fetch : fetchNew)(presaleId ? `/api/shows/${showId}/presales/${presaleId}` : `/api/shows/${showId}/presales`, {
    method: presaleId ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...presaleRequest(draft), ...(existing ? { opened: { ...presaleRequest(existing.opened), codeIsShareable: undefined } } : {}) }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Could not save the presale')
}

/** `required` adds the browser's own required check (the presale dialog); the show form checks when the show is saved. */
export function PresaleFields({ draft, onChange, required = false }: { draft: PresaleDraft; onChange: (next: PresaleDraft) => void; required?: boolean }) {
  const set = <K extends keyof PresaleDraft>(key: K, value: PresaleDraft[K]) => onChange({ ...draft, [key]: value })
  return (
    <>
      <Field label="Type" required>
        <NativeSelect value={draft.type} onChange={(event) => set('type', event.target.value as PresaleType)}>
          {PRESALE_TYPES.map((value) => <option key={value} value={value}>{PRESALE_TYPE_LABELS[value]}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Provider" required description="For example Ticketmaster or the venue box office.">
        <Input value={draft.provider} maxLength={PRESALE_PROVIDER_MAX} onChange={(event) => set('provider', event.target.value)} required={required} />
      </Field>
      <Field label="Starts" required description={`At least ${PRESALE_MIN_LEAD_MINUTES} minutes from now, in the time zone below.`}>
        <Input type="datetime-local" value={draft.startsLocal} onChange={(event) => set('startsLocal', event.target.value)} required={required} />
      </Field>
      <Field label="Time zone" required>
        <MenuSelect value={draft.timeZone} onValueChange={(zone) => set('timeZone', zone)}
          groups={[{ options: presaleZoneChoices(draft.timeZone).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })) }]} />
      </Field>
      <Field label="Link" description="Optional. The sale page, https only.">
        <Input type="url" inputMode="url" value={draft.link} maxLength={500} placeholder="https://" onChange={(event) => set('link', event.target.value)} />
      </Field>
      <Field label="Shareable code" description="Optional. Shown to every member and posted to Discord.">
        <Input value={draft.code} maxLength={40} autoCapitalize="characters" autoComplete="off" spellCheck={false}
          onChange={(event) => onChange({ ...draft, code: event.target.value, shareable: event.target.value.trim() ? draft.shareable : false })} />
      </Field>
      {draft.code.trim() !== '' && (
        <CheckboxField checked={draft.shareable} onChange={(event) => set('shareable', event.target.checked)}
          label="This code is safe to share with the whole group"
          description="Never enter a personal or single-use code." />
      )}
    </>
  )
}
