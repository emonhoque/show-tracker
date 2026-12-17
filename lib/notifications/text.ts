// Text and link rules shared by the engine, the Notification Center and the tests. No server-only imports: client components use it.

export const LIMITS = { title: 120, body: 300, reason: 200, dedupKey: 200, topic: 120, url: 300 } as const

/** Cuts text to at most `max` characters on a word boundary where it can, ending with an ellipsis. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`
}

/**
 * A deep link is a path in this application: one leading slash, not two, no whitespace or backslash. The service worker
 * and the Notification Center both refuse anything else when they open it.
 */
export function isInternalPath(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= LIMITS.url && value.startsWith('/')
    && value[1] !== '/' && !/[\s\\]/.test(value)
}
