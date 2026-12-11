// Migration lineages (docs: supabase/baseline/README.md). A database's migration history is one of the lineages declared in
// supabase/lineages.json, optionally followed by incremental migrations:
//
//   chain-001    the 41 historical migrations (hosted development);
//   baseline-r1  the consolidated baseline, three files (every new database).
//
// Two databases of different lineages can hold the same schema (that is what the equivalence tooling proves), so "the history lists the
// expected versions" is checked against the lineage the database belongs to, never against one global list. Pure: no database, no
// file system except for `loadLineages`.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const VERSION = /^\d{14}$/

export function loadLineages(path = fileURLToPath(new URL('../../supabase/lineages.json', import.meta.url))) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * @param {string[]} versions    the applied versions of a database (any order)
 * @param {object} lineages      the parsed supabase/lineages.json
 * @param {string[]} incremental the versions of the incremental migrations that exist after the baseline, in order
 * @returns {{ ok: true, lineage: string, incremental: string[] } | { ok: false, reason: string }}
 */
export function classifyHistory(versions, lineages, incremental = []) {
  if (!Array.isArray(versions) || !versions.every((v) => VERSION.test(v))) return { ok: false, reason: 'the history is not a list of 14-digit versions' }
  const have = [...versions].sort()
  if (new Set(have).size !== have.length) return { ok: false, reason: 'the history repeats a version' }
  const reasons = []
  for (const [id, lineage] of Object.entries(lineages.lineages)) {
    const base = lineage.versions
    if (!base.every((v, i) => have[i] === v)) { reasons.push(`${id}: the first ${base.length} versions are not exactly its own`); continue }
    const rest = have.slice(base.length)
    // The remaining versions must be the incremental migrations, from the first, in order, with none skipped.
    if (rest.every((v, i) => v === incremental[i])) return { ok: true, lineage: id, incremental: rest }
    reasons.push(`${id}: the versions after it are not the incremental migrations in order (${rest.filter((v, i) => v !== incremental[i]).slice(0, 3).join(', ')})`)
  }
  return { ok: false, reason: `the history belongs to no known lineage (${reasons.join('; ')})` }
}

/** The history a database of the lineage has when it holds every incremental migration: the base, then the incremental versions. */
export function expectedHistory(lineageId, lineages, incremental = []) {
  const lineage = lineages.lineages[lineageId]
  if (!lineage) throw new Error(`unknown lineage ${lineageId}`)
  return [...lineage.versions, ...incremental]
}
