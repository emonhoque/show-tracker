import type { SupabaseClient } from '@supabase/supabase-js'

// MAINT-19F: how many awards and members a secret badge has, for the administrator's catalog and the revocation
// confirmation. A secret badge's awards are its key and its merchandise twin (secret_merch_<name>), every yearly
// edition, claimed or not; MIG-048 counts the same way and refuses a confirmation whose counts are out of date.

export interface SecretAwardRow {
  badge_key: string
  user_id: string | null
  legacy_user_name: string | null
}

export interface SecretAwardCount { awards: number; members: number }

/** secret_illenium_award → secret_merch_illenium_award (private.secret_twin_key). */
export const secretTwinKey = (key: string) => `secret_merch_${key.slice('secret_'.length)}`

/** Award and distinct-holder counts per definition key, from the award rows of every secret key. */
export function countSecretAwards(keys: readonly string[], rows: readonly SecretAwardRow[]): Map<string, SecretAwardCount> {
  const owner = new Map<string, string>()
  for (const key of keys) {
    owner.set(key, key)
    owner.set(secretTwinKey(key), key)
  }
  const holders = new Map<string, Set<string>>()
  const counts = new Map<string, SecretAwardCount>(keys.map((key) => [key, { awards: 0, members: 0 }]))
  for (const row of rows) {
    const key = owner.get(row.badge_key)
    if (!key) continue
    counts.get(key)!.awards++
    const holder = row.user_id ?? `legacy:${row.legacy_user_name ?? ''}`
    const seen = holders.get(key) ?? new Set<string>()
    seen.add(holder)
    holders.set(key, seen)
  }
  for (const [key, seen] of holders) counts.get(key)!.members = seen.size
  return counts
}

const PAGE = 1000

/** Every award row of the given keys (and their twins), read in pages with the secret-key client. */
export async function readSecretAwardRows(
  supabase: SupabaseClient,
  keys: readonly string[],
): Promise<SecretAwardRow[] | null> {
  const wanted = keys.flatMap((key) => [key, secretTwinKey(key)])
  if (wanted.length === 0) return []
  const rows: SecretAwardRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('user_badges').select('badge_key, user_id, legacy_user_name')
      .in('badge_key', wanted).order('badge_key').order('user_id').order('legacy_user_name').order('scope_year').range(from, from + PAGE - 1)
    if (error || !Array.isArray(data)) return null
    rows.push(...(data as SecretAwardRow[]))
    if (data.length < PAGE) return rows
  }
}
