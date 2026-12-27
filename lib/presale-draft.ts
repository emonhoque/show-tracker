// A presale while it is typed, in the presale dialog of a show and in the show form. No screen and no request here.
import { defaultPresaleZone, type PresaleType } from '@/lib/presales'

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

/** The draft as the server reads it (lib/presale-schemas.ts). */
export const presaleRequest = (draft: PresaleDraft) => ({
  type: draft.type, startsLocal: draft.startsLocal, timeZone: draft.timeZone, provider: draft.provider,
  link: draft.link.trim() || null, code: draft.code.trim() || null,
  codeIsShareable: draft.code.trim() ? draft.shareable : undefined,
})
