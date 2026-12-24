'use client'

/*
 * A page left open over a deployment can ask for a part of its own code that the new deployment no longer has (a dialog, a chart: code
 * loaded when first wanted). The member would see a control that does nothing, or an error, until they reload. So the page reloads
 * itself, once: only for a script or style sheet of this site that the server confirms is gone, and never twice for the same file or
 * within a minute, so a fault that a reload does not cure cannot become a loop.
 */

const KEY = 'show-tracker-reloaded'
const ONCE_EVERY_MS = 60_000

function missingFile(target: EventTarget | null): string | null {
  const element = target as Partial<HTMLScriptElement & HTMLLinkElement> | null
  const address = element?.tagName === 'SCRIPT' ? element.src : element?.tagName === 'LINK' && element.rel === 'stylesheet' ? element.href : null
  if (!address) return null
  const url = new URL(address, window.location.href)
  return url.origin === window.location.origin && url.pathname.startsWith('/_next/static/') ? url.pathname : null
}

/** Whether this file may cause a reload now; notes that it did. Without session storage it may not: nothing would stop a loop. */
function mayReload(path: string): boolean {
  try {
    const last = JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}') as { path?: string; at?: number }
    if (last.path === path || Date.now() - (last.at ?? 0) < ONCE_EVERY_MS) return false
    window.sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }))
    return true
  } catch {
    return false
  }
}

export function recoverMissingCode(reload: () => void = () => window.location.reload()): () => void {
  const failed = async (event: Event) => {
    const path = missingFile(event.target)
    if (!path) return
    try {
      const answer = await fetch(path, { method: 'HEAD', cache: 'no-store' })
      if ((answer.status === 404 || answer.status === 410) && mayReload(path)) reload()
    } catch {
      // No connection: the file may well be there.
    }
  }
  // A file that fails to load tells only its own element, so the event is caught on its way down.
  window.addEventListener('error', failed, true)
  return () => window.removeEventListener('error', failed, true)
}
