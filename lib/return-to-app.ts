/**
 * Calls back when somebody comes back to an open page: the app is in front again, the window has the focus again, or the connection is back. The page may still be
 * hidden, so whoever asks looks at `document.visibilityState`. Returns what ends it.
 */
export function onReturn(back: () => void): () => void {
  document.addEventListener('visibilitychange', back)
  window.addEventListener('focus', back)
  window.addEventListener('online', back)
  return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); window.removeEventListener('online', back) }
}
