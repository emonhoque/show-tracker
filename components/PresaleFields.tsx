'use client'

// The presale fields, shared by the presale dialog on a show's page (FT-0314) and the optional, collapsed "Presale" section of
// Add show and Edit show. Whichever form holds them keeps the draft; saving always goes through the same presale route
// (POST /api/shows/<id>/presales), so a presale added from a show form is checked and scheduled exactly like one added on the page.
import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { DialogSection } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { MenuSelect, NativeSelect } from '@/components/ui/select'
import {
  PRESALE_MIN_LEAD_MINUTES, PRESALE_PROVIDER_MAX, PRESALE_REMINDER_LEAD_MINUTES, PRESALE_TYPES, PRESALE_TYPE_LABELS,
  defaultPresaleZone, presaleZoneChoices, type PresaleType,
} from '@/lib/presales'

export interface PresaleDraft {
  type: PresaleType
  provider: string
  timeZone: string
  /** The wall-clock start, typed in `timeZone`; the server makes the instant. */
  startsLocal: string
  link: string
  code: string
  shareable: boolean
}

export const emptyPresaleDraft = (): PresaleDraft => ({
  type: 'fan_club', provider: '', timeZone: defaultPresaleZone(), startsLocal: '', link: '', code: '', shareable: false,
})

/** Whether anything was typed. A form adds a presale only when it was, so an opened but untouched section adds nothing. */
export const presaleDraftEntered = (draft: PresaleDraft) =>
  Boolean(draft.provider.trim() || draft.startsLocal || draft.link.trim() || draft.code.trim())

/** The first problem with a presale draft, or '' when it can be saved. */
export function presaleDraftError(draft: PresaleDraft): string {
  if (!draft.provider.trim()) return 'Enter the provider, for example Ticketmaster.'
  if (!draft.startsLocal) return 'Enter the date and time the presale starts.'
  if (draft.code.trim() && !draft.shareable) return 'Confirm that the code is safe to share with the group, or clear it.'
  return ''
}

/** Saves a draft as a new presale on `showId`, or corrects `presaleId`. Throws an Error with the server's message. */
export async function savePresaleDraft(showId: string, draft: PresaleDraft, presaleId?: string): Promise<void> {
  const response = await fetch(presaleId ? `/api/shows/${showId}/presales/${presaleId}` : `/api/shows/${showId}/presales`, {
    method: presaleId ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: draft.type, startsLocal: draft.startsLocal, timeZone: draft.timeZone, provider: draft.provider,
      link: draft.link.trim() || null, code: draft.code.trim() || null,
      codeIsShareable: draft.code.trim() ? draft.shareable : undefined,
    }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Could not save the presale')
}

/** `required` adds the browser's own required check (the presale dialog); the optional form section checks when the show is saved. */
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

/**
 * The "Presale" section of Add show and Edit show, just before the poster. Closed until the member opens it; closing it keeps
 * what was typed and says so, so nothing is added without being visible.
 */
export function PresaleFormSection({ draft, onChange, existingNote }: {
  draft: PresaleDraft
  onChange: (next: PresaleDraft) => void
  /** Edit only: where the presales already on the show are managed. */
  existingNote?: boolean
}) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const entered = presaleDraftEntered(draft)
  return (
    <DialogSection>
      <button type="button" className="presale-section-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
        <span className="presale-section-title">Presale <span className="presale-section-optional">(optional)</span></span>
        {entered && !open && <span className="presale-section-pending">Will be added when you save</span>}
        <ChevronDown aria-hidden="true" className={`presale-section-chevron${open ? ' presale-section-chevron-open' : ''}`} />
      </button>
      {open && (
        <div id={panelId} className="presale-section-panel">
          <p className="presale-section-lede">
            The group is reminded in Discord {PRESALE_REMINDER_LEAD_MINUTES} minutes before it starts.
            {existingNote ? ' Presales already on this show are changed on the show page.' : ''}
          </p>
          <PresaleFields draft={draft} onChange={onChange} />
        </div>
      )}
    </DialogSection>
  )
}
