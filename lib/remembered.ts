/**
 * Keeps what a pure function answered, by key. A long list works out the same show's date many times over, and one time-zone
 * conversion costs more than the rest of its row's text. When it holds `most` answers it starts again, so it cannot grow for ever.
 */
export function remembered<T>(work: (key: string) => T, most = 5000): (key: string) => T {
  const known = new Map<string, T>()
  return (key) => {
    const found = known.get(key)
    if (found !== undefined) return found
    const made = work(key)
    if (known.size >= most) known.clear()
    known.set(key, made)
    return made
  }
}
