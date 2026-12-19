// The one clipboard helper (FT-0207, FT-0334). The texts members copy are built in pure modules (formatShowAsText in
// lib/show-share.ts, lib/copy-text.ts); the feedback after a copy is one place too: lib/hooks/use-copy.ts.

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
