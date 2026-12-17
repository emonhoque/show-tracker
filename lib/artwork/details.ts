// The show details a member can copy from the share window instead of the picture (FT-0207): plain text, built from the
// same allow-listed input the image is drawn from, so it holds only what the image shows. It never includes the names of
// who is going or went, expenses, ticket information or notes.
import type { ArtworkInput } from './input'

const SEPARATOR = ' · '

export function showDetailsText(input: ArtworkInput): string {
  const when = input.date ? `${input.date.weekday}, ${input.date.month} ${input.date.day}, ${input.date.year}` : ''
  const lines = [
    input.title,
    [when, input.time].filter(Boolean).join(SEPARATOR),
    [input.venue, input.city].filter(Boolean).join(', '),
    [...input.headliners, ...input.support].length ? `Lineup: ${[...input.headliners, ...input.support].join(SEPARATOR)}` : '',
    input.local.length ? `Local support: ${input.local.join(SEPARATOR)}` : '',
  ]
  return lines.filter(Boolean).join('\n')
}

/**
 * Puts text on the clipboard. The asynchronous clipboard needs a secure page and a permitted request; where it is missing
 * or refuses, a hidden text field and the older copy command are tried. Resolves false when neither works, so the caller can say so.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the older route.
  }
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.setAttribute('aria-hidden', 'true')
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  // Inside the open dialog when there is one: its focus trap would refuse a field placed outside it.
  const host = (document.activeElement as HTMLElement | null)?.closest('[role="dialog"]') ?? document.body
  host.appendChild(field)
  try {
    field.select()
    field.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
  }
}
