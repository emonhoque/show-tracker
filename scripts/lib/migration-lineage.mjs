// Migration lineages (docs: supabase/README.md). A database's migration history is one of the lineages declared in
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

/** True when `have` (sorted) is a strict, non-empty prefix of `base`: an installation that stopped part-way. */
const isPartial = (have, base) => have.length > 0 && have.length < base.length && have.every((v, i) => v === base[i])

/**
 * What may be applied next to a database, decided from its migration history and from whether it holds any application objects. The
 * decision never connects to a database; the two facts are read by the caller (supabase/diagnostics/migration-state.sql).
 *
 *   empty history + empty schema        -> install the newest baseline, then every incremental migration;
 *   known lineage + incrementals in order -> apply only the incrementals the database lacks (none: up to date);
 *   anything else                        -> refused, with the reason (mixed, partial, missing, unexpected or out-of-order versions,
 *                                           a baseline against a populated database, a history without a schema, an unknown lineage).
 *
 * @param {string[]} versions    the applied versions of the database (any order); empty for a database with no history
 * @param {'empty'|'populated'} state  whether the database holds any application object (tables, views or functions in public, or the private schema)
 * @param {object} lineages      the parsed supabase/lineages.json
 * @param {string[]} incremental the versions of the incremental migrations of the repository, in order
 * @returns {{ ok: true, action: 'install-baseline'|'apply-incremental'|'up-to-date', lineage: string, apply: string[] } | { ok: false, reason: string }}
 */
export function planApplication(versions, state, lineages, incremental = []) {
  if (state !== 'empty' && state !== 'populated') return { ok: false, reason: 'the schema state of the database is unknown (expected "empty" or "populated")' }
  if (!Array.isArray(versions) || !versions.every((v) => VERSION.test(v))) return { ok: false, reason: 'the history is not a list of 14-digit versions' }
  const have = [...versions].sort()
  const baselines = Object.entries(lineages.lineages).filter(([, l]) => l.kind === 'baseline')
  const newest = baselines.at(-1)
  if (!newest) return { ok: false, reason: 'no baseline lineage is declared' }
  if (have.length === 0) {
    if (state === 'populated') return { ok: false, reason: 'the database holds application objects but no migration history: a baseline installs an empty database only and is never applied to a populated one' }
    return { ok: true, action: 'install-baseline', lineage: newest[0], apply: [...newest[1].versions, ...incremental] }
  }
  if (state === 'empty') return { ok: false, reason: 'the history lists migrations but the database holds none of the application schema: the history and the schema do not belong together' }
  for (const [id, l] of Object.entries(lineages.lineages)) {
    if (isPartial(have, l.versions)) return { ok: false, reason: `a partial installation of ${id} (${have.length} of ${l.versions.length} versions): it is not completed in place; recreate the database empty and install again` }
  }
  // The history is a lineage followed by the first k incremental migrations; the database is behind by the rest.
  const r = classifyHistory(versions, lineages, incremental)
  if (!r.ok) return r
  const apply = incremental.slice(r.incremental.length)
  return { ok: true, action: apply.length ? 'apply-incremental' : 'up-to-date', lineage: r.lineage, apply }
}

