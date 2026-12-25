import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Saves one row in a table whose UPDATE grant covers only the values, never the key.
 *
 * `upsert` cannot be used there: PostgREST turns it into `on conflict do update set` over every column it was sent, the key
 * included, so the database refuses it for want of UPDATE on the key (42501), even for a brand new row. This updates the row and
 * inserts it when there is none; a row created in between (23505) is updated.
 */
export async function updateOrInsert(
  db: SupabaseClient,
  table: string,
  key: Record<string, string>,
  values: Record<string, unknown>,
): Promise<{ error: { code?: string; message: string } | null }> {
  const columns = Object.keys(key).join(', ')
  const update = () => db.from(table).update(values).match(key).select(columns)
  const updated = await update()
  if (updated.error || (updated.data ?? []).length > 0) return { error: updated.error }
  const { error } = await db.from(table).insert({ ...key, ...values })
  if (error?.code !== '23505') return { error }
  return { error: (await update()).error }
}
