/**
 * Returns a same-origin relative path safe to redirect to after auth.
 * Rejects absolute URLs, protocol-relative URLs ("//host") and backslash
 * tricks ("/\host"), falling back to "/".
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return fallback
  }
  if (/[\u0000-\u001f]/.test(next)) return fallback
  return next
}
