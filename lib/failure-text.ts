/**
 * What a failed action says to the member. The app's own errors carry their sentence (usually the server's). Without a connection the
 * browser throws a TypeError with its own words instead ("Failed to fetch", "Load failed"), which say neither what failed nor what to
 * do: then it is `fallback`, the sentence for this action, with the advice to check the connection.
 */
export function failureText(caught: unknown, fallback: string): string {
  if (!(caught instanceof Error)) return fallback
  if (!(caught instanceof TypeError)) return caught.message || fallback
  const what = fallback.replace(/\s*Try again\.$/, '').replace(/[^.!?]$/, '$&.')
  return `${what} Check your connection and try again.`
}
