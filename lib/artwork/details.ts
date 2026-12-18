// The clipboard helper behind "Copy info" in the share window (FT-0207). The text itself is `formatShowAsText` in
// lib/show-share.ts, the same words the show's actions menu copies, so the two never drift apart.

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
