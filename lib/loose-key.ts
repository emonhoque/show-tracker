// Shared by the importer's suggestions and the directory searches; on its own so the directories do not download zod.
/** A looser key for "similar" suggestions only: accents, punctuation, "&" and a leading "The" ignored. Never for identity. */
export function looseKey(value: string | null | undefined): string {
  return (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /, '')
}
