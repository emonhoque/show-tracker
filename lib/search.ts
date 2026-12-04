/**
 * Shared, case- and accent-insensitive text normalization for local (client)
 * search over already-loaded collections. Used by Music, Merchandise and any
 * list that filters instantly as the user types with the shared SearchField.
 */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

/** True when every whitespace-separated term of `query` appears in `fields`. */
export function matchesSearch(fields: Array<string | null | undefined>, query: string): boolean {
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const haystack = normalizeSearchText(fields.filter(Boolean).join(' '))
  return terms.every((term) => haystack.includes(term))
}
