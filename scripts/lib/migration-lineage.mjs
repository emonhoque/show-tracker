// Migration lineages (docs: supabase/README.md). A database's migration history is one of the lineages declared in
// supabase/lineages.json, optionally followed by incremental migrations:
//
//   chain-001    the 41 historical migrations (hosted development);
//   baseline-r1  the consolidated baseline, three files (every new database).
//
// Two databases of different lineages can hold the same schema (that is what the equivalence tooling proves), so "the history lists the
// expected versions" is checked against the lineage the database belongs to, never against one global list. Pure: no database, no
// file system except for `loadLineages`.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

/**
 * Reads what supabase/diagnostics/migration-state.sql printed. Fails closed: a probe that failed (no output), was cut off (no closing line, or a
 * count that does not match), is malformed (an unknown, blank or out-of-order line) or contradicts itself (two states, a repeated version) is
 * refused, never read as "an empty database" or "an empty history".
 * @param {string} text  the probe's standard output
 * @returns {{ ok: true, state: 'empty'|'populated', versions: string[] } | { ok: false, reason: string }}
 */
export function parseProbeOutput(text) {
  const refuse = (reason) => ({ ok: false, reason: `the probe output is not usable: ${reason}` })
  if (typeof text !== 'string' || text.trim() === '') return refuse('it is empty (the connection or the query failed)')
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.endsWith('\n')) return refuse('it does not end with a line break (cut off)')
  const lines = normalized.slice(0, -1).split('\n')
  let state, complete
  const versions = []
  for (const [i, line] of lines.entries()) {
    let m
    if ((m = /^state:(.*)$/.exec(line))) {
      if (state !== undefined) return refuse(m[1] === state ? 'the state is given twice' : `conflicting states (${state}, ${m[1]})`)
      if (i !== 0) return refuse('the state is not the first line')
      if (m[1] !== 'empty' && m[1] !== 'populated') return refuse(`unknown state "${m[1].slice(0, 20)}"`)
      state = m[1]
    } else if ((m = /^version:(.*)$/.exec(line))) {
      if (state === undefined) return refuse('a version comes before the state')
      if (complete !== undefined) return refuse('a line follows the closing line')
      if (!VERSION.test(m[1])) return refuse('a version is not 14 digits')
      if (versions.includes(m[1])) return refuse(`the version ${m[1]} is listed twice`)
      versions.push(m[1])
    } else if ((m = /^probe:complete versions=(\d+)$/.exec(line))) {
      if (complete !== undefined) return refuse('the closing line is given twice')
      complete = Number(m[1])
    } else {
      return refuse(line === '' ? 'it holds a blank line' : 'it holds a line the probe never prints')
    }
    if (complete !== undefined && i !== lines.length - 1) return refuse('a line follows the closing line')
  }
  if (state === undefined) return refuse('no state line')
  if (complete === undefined) return refuse('no closing line (cut off)')
  if (complete !== versions.length) return refuse(`the closing line counts ${complete} versions but ${versions.length} were printed (cut off or altered)`)
  return { ok: true, state, versions }
}

// ---- Integrity pins of incremental migrations -------------------------------------------------------------------------------------
// Three classes of migration file, each pinned in its own place and never mixed (docs: supabase/README.md, "Integrity pins"):
//   the 41 archived historical migrations   tests/infrastructure/migration-integrity.test.mjs   immutable, exactly 41, never extended
//   the accepted baseline revision files    tests/infrastructure/migration-lineage.test.mjs      one set per revision, pinned at acceptance
//   incremental migrations (after the last baseline version)
//                                           tests/infrastructure/incremental-migrations.test.mjs  one line each, added when it is applied
// The functions below serve the third class; they read nothing but the directory they are given.

/** The SHA-256 of a migration file's text with line endings normalised to LF, as every pin in this repository is computed. */
export const pinOf = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')

/** The text of every `YYYYMMDDHHMMSS_name.sql` file of a directory whose version is after `lastBaselineVersion`, by file name, in order. */
export function readIncrementalFiles(dir, lastBaselineVersion) {
  const names = readdirSync(dir).filter((f) => f.endsWith('.sql') && (!/^\d{14}_/.test(f) || f.slice(0, 14) > lastBaselineVersion)).sort()
  return new Map(names.map((f) => [f, readFileSync(join(dir, f), 'utf8')]))
}

/**
 * Checks the incremental migrations of a directory against their pins and returns the problems (an empty list: intact).
 *
 *   - a pinned file was modified, renamed or deleted;
 *   - a pin names something that is not an incremental migration (a baseline or historical file, or a badly named one);
 *   - a file is not named YYYYMMDDHHMMSS_description.sql, or two files share a version;
 *   - an UNPINNED file has a version lower than a pinned one (a migration inserted or renumbered before one that was already applied).
 * An unpinned file after the last pin is allowed: it is not applied to a database yet, and is pinned in the change that records it as applied.
 *
 * @param {Map<string, string>} files  file name -> text, as readIncrementalFiles returns
 * @param {Record<string, string>} pins file name -> SHA-256 of the LF-normalised text
 * @param {string} lastBaselineVersion the last version of the newest baseline revision
 */
export function verifyIncrementalPins(files, pins, lastBaselineVersion) {
  const problems = []
  const NAME = /^\d{14}_[a-z0-9_]+\.sql$/
  for (const name of files.keys()) if (!NAME.test(name)) problems.push(`${name}: not named YYYYMMDDHHMMSS_description.sql`)
  const versions = [...files.keys()].filter((n) => NAME.test(n)).map((n) => n.slice(0, 14))
  for (const v of new Set(versions.filter((x, i) => versions.indexOf(x) !== i))) problems.push(`version ${v} belongs to more than one file`)
  for (const [name, digest] of Object.entries(pins)) {
    if (!NAME.test(name) || name.slice(0, 14) <= lastBaselineVersion) problems.push(`${name}: pinned, but not an incremental migration (versions after ${lastBaselineVersion})`)
    else if (!/^[0-9a-f]{64}$/.test(digest)) problems.push(`${name}: the pin is not a SHA-256`)
    else if (!files.has(name)) problems.push(`${name}: pinned but missing (deleted, renamed or renumbered)`)
    else if (pinOf(files.get(name)) !== digest) problems.push(`${name}: changed since it was pinned (an applied migration is never edited: add a roll-forward file)`)
  }
  const highest = Object.keys(pins).filter((n) => NAME.test(n)).map((n) => n.slice(0, 14)).sort().at(-1)
  if (highest) for (const name of files.keys()) if (NAME.test(name) && !(name in pins) && name.slice(0, 14) < highest) problems.push(`${name}: not pinned, but versioned before the pinned ${highest} (inserted or renumbered before an applied migration)`)
  return problems
}
