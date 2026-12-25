/**
 * Saves that carry a whole record, one after the other. Each change starts from what is on the screen, not from the last saved
 * answer, so a second change made before the first one has arrived keeps it. The screen shows a change at once; when the last
 * open save is answered it shows what the server holds, which also takes back a change that failed.
 */
export type SaveResult<T> = { value: T } | { error: string }

export function createChoiceSaves<T>({ send, show }: {
  send: (body: unknown) => Promise<SaveResult<T>>
  show: (value: T) => void
}) {
  let saved: T | null = null
  let shown: T | null = null
  let open = 0
  let last: Promise<unknown> = Promise.resolve()

  return {
    loaded(value: T) {
      saved = value
      if (open === 0) { shown = value; show(value) }
    },
    /** Resolves to what went wrong, or null when it is saved. */
    async save(change: (current: T) => { next: T; body: unknown }): Promise<string | null> {
      if (shown === null) return null
      const { next, body } = change(shown)
      shown = next
      show(next)
      open += 1
      const answer = last.then(() => send(body))
      last = answer.catch(() => undefined)
      const result = await answer.catch((): SaveResult<T> => ({ error: 'Your choices could not be saved. Check your connection and try again.' }))
      open -= 1
      if ('value' in result) saved = result.value
      if (open === 0 && saved !== null) { shown = saved; show(saved) }
      return 'error' in result ? result.error : null
    },
  }
}
