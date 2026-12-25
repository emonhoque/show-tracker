// Migration lineages (docs: supabase/README.md). A database's migration history is one of the lineages declared in
// supabase/lineages.json, optionally followed by incremental migrations:
//
//   chain-001    the 41 historical migrations (no live database);
//   baseline-r1  the first consolidated baseline, three files, and the migrations after it (production, hosted development);
//   baseline-r2  the newest revision, three files (every new database until a later revision replaces it). Later ones are declared at a release
//                checkpoint (docs: supabase/README.md, "Rolling baseline convention").
//
// A baseline revision that a later one supersedes keeps its three files and the incremental migrations it folded (`folded`) in its
// archive directory. A database of ANY lineage reaches the current schema by the same sequence: the incrementals folded by every revision
// from its own onward, then the incrementals that still sit in supabase/migrations (`incrementalSequence`).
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

/** The baseline lineages in declaration order, as [id, lineage] pairs. */
export const baselinesOf = (lineages) => Object.entries(lineages.lineages).filter(([, l]) => l.kind === 'baseline')

/** The newest declared baseline: the one every new database installs. */
export const newestBaseline = (lineages) => baselinesOf(lineages).at(-1)

/**
 * The incremental versions a database of the lineage needs, in order: those folded into every baseline revision from this lineage onward
 * (a lineage that is not a baseline, the historical chain, is older than all of them), then those of the repository.
 * For one revision and no fold this is the repository's list alone.
 * @param {string} lineageId
 * @param {object} lineages
 * @param {string[]} incremental the versions of the incremental migrations in supabase/migrations, in order
 */
export function incrementalSequence(lineageId, lineages, incremental = []) {
  const ids = Object.keys(lineages.lineages)
  const at = ids.indexOf(lineageId)
  if (at < 0) throw new Error(`unknown lineage ${lineageId}`)
  const folded = ids.slice(at).flatMap((id) => (lineages.lineages[id].kind === 'baseline' ? lineages.lineages[id].folded?.versions ?? [] : []))
  return [...folded, ...incremental]
}

/**
 * Problems in the declaration itself (an empty list: sound). The order of declaration is the order of history: every version is a
 * 14-digit timestamp, strictly increasing from the first lineage to the last across lineages and across what each one folded, each file
 * name starts with its version, and a baseline revision names what it supersedes and the archive that holds its files.
 */
export function validateLineages(lineages) {
  const problems = []
  const entries = Object.entries(lineages.lineages)
  if (!entries.length) return ['no lineage is declared']
  let previous = ''
  for (const [id, l] of entries) {
    if (l.kind !== 'chain' && l.kind !== 'baseline') { problems.push(`${id}: kind is neither chain nor baseline`); continue }
    const lists = [['versions', l.versions, l.files]]
    if (l.kind === 'baseline') lists.push(['folded', l.folded?.versions ?? [], l.folded?.files ?? []])
    for (const [what, versions, files] of lists) {
      if (!Array.isArray(versions) || !versions.every((v) => VERSION.test(v))) { problems.push(`${id}: ${what} is not a list of 14-digit versions`); continue }
      if (!Array.isArray(files) || files.length !== versions.length || files.some((f, i) => !f.startsWith(`${versions[i]}_`) || !f.endsWith('.sql'))) problems.push(`${id}: ${what} files do not match its versions`)
      for (const v of versions) { if (v <= previous) problems.push(`${id}: version ${v} is not after ${previous}`); previous = v }
    }
    if (l.kind === 'baseline') {
      if (!l.versions.length) problems.push(`${id}: a baseline has at least one file`)
      const next = entries[entries.findIndex(([x]) => x === id) + 1]?.[1]
      if (next?.kind === 'baseline') {
        if (!l.archive) problems.push(`${id}: superseded by a later revision but names no archive directory`)
        if (next.supersedes !== id) problems.push(`${entries[entries.findIndex(([x]) => x === id) + 1][0]}: must say that it supersedes ${id}`)
      } else if (l.folded?.versions?.length) problems.push(`${id}: the newest baseline folds nothing (its incrementals are still in supabase/migrations)`)
    }
  }
  return problems
}

/**
 * @param {string[]} versions    the applied versions of a database (any order)
 * @param {object} lineages      the parsed supabase/lineages.json
 * @param {string[]} incremental the versions of the incremental migrations in supabase/migrations (after the newest baseline), in order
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
    // The remaining versions must be the incremental migrations of this lineage, from the first, in order, with none skipped.
    const sequence = incrementalSequence(id, lineages, incremental)
    if (rest.every((v, i) => v === sequence[i])) return { ok: true, lineage: id, incremental: rest }
    reasons.push(`${id}: the versions after it are not the incremental migrations in order (${rest.filter((v, i) => v !== sequence[i]).slice(0, 3).join(', ')})`)
  }
  return { ok: false, reason: `the history belongs to no known lineage (${reasons.join('; ')})` }
}

/** The history a database of the lineage has when it holds every incremental migration: the base, then the incremental versions. */
export function expectedHistory(lineageId, lineages, incremental = []) {
  const lineage = lineages.lineages[lineageId]
  if (!lineage) throw new Error(`unknown lineage ${lineageId}`)
  return [...lineage.versions, ...incrementalSequence(lineageId, lineages, incremental)]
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
  const newest = newestBaseline(lineages)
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
  const apply = incrementalSequence(r.lineage, lineages, incremental).slice(r.incremental.length)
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
//   incremental migrations (after the first baseline revision; a revision that folds them archives them, and they stay pinned)
//                                           tests/infrastructure/incremental-migrations.test.mjs  one line each, added when it is applied
// The functions below serve the third class; they read nothing but the directories they are given.

/** The SHA-256 of a migration file's text with line endings normalised to LF, as every pin in this repository is computed. */
export const pinOf = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')

/**
 * Where every migration file of the declared lineages lives, by file name, as paths relative to the repository root: the historical and
 * superseded files in their archive directory, the newest revision's files and the incrementals still in supabase/migrations.
 * @param {object} lineages
 * @param {string[]} incrementalFiles names of the incremental files in `directory`
 * @param {string} directory the repository-relative directory of the active migrations
 */
export function fileLocations(lineages, incrementalFiles, directory = 'supabase/migrations') {
  const where = new Map()
  const newest = newestBaseline(lineages)?.[0]
  for (const [id, l] of Object.entries(lineages.lineages)) {
    const dir = id === newest ? directory : l.archive
    for (const f of [...(l.files ?? []), ...(l.folded?.files ?? [])]) where.set(f, `${dir}/${f}`)
  }
  for (const f of incrementalFiles) where.set(f, `${directory}/${f}`)
  return where
}

/** The incremental migrations that revisions folded and archived: file name -> text, read from each revision's archive directory under `root`. */
export function readFoldedFiles(lineages, root) {
  const out = new Map()
  for (const [, l] of baselinesOf(lineages)) for (const f of l.folded?.files ?? []) out.set(f, readFileSync(join(root, l.archive, f), 'utf8'))
  return out
}

/**
 * The two records that make an archive verifiable: MANIFEST.json and SHA256SUMS, as verifyArchive reads them.
 * @param {string} lineageId
 * @param {Map<string, string>} files file name -> text, in the order the lineage declares them (its own files, then the folded ones)
 * @returns {{ 'MANIFEST.json': string, 'SHA256SUMS': string }}
 */
export function archiveRecords(lineageId, files) {
  const entries = [...files].map(([file, text]) => ({ file, version: file.slice(0, 14), sha256: pinOf(text) }))
  const manifest = {
    lineage: lineageId, count: entries.length, files: entries,
    bytes: [...files.values()].reduce((n, t) => n + Buffer.byteLength(t), 0),
    lines: [...files.values()].reduce((n, t) => n + t.split('\n').length - 1, 0),
  }
  return { 'MANIFEST.json': `${JSON.stringify(manifest, null, 2)}\n`, SHA256SUMS: entries.map((e) => `${e.sha256}  ${e.file}`).join('\n') + '\n' }
}

/**
 * Problems in an archive directory (an empty list: sound). The archive holds exactly the lineage's files (and the incrementals it folded),
 * LF only, each listed in MANIFEST.json and SHA256SUMS with the digest of its text, and the manifest's totals are right.
 * @param {string} dir the archive directory
 * @param {string} lineageId
 * @param {string[]} files the file names the lineage declares (its own, then the folded ones), in order
 */
export function verifyArchive(dir, lineageId, files) {
  const problems = []
  const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  if (JSON.stringify(sql) !== JSON.stringify([...files].sort())) problems.push(`${lineageId}: the archive does not hold exactly the declared files`)
  let manifest
  try { manifest = JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8')) } catch { return [...problems, `${lineageId}: MANIFEST.json is missing or not JSON`] }
  const sums = new Map()
  try { for (const l of readFileSync(join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n')) { const [digest, name] = l.split(/\s+\*?/); sums.set(name, digest) } } catch { problems.push(`${lineageId}: SHA256SUMS is missing`) }
  if (manifest.lineage !== lineageId) problems.push(`${lineageId}: the manifest names lineage ${manifest.lineage}`)
  if (JSON.stringify(manifest.files?.map((e) => e.file)) !== JSON.stringify(files)) problems.push(`${lineageId}: the manifest lists other files than the declaration, or in another order`)
  if (manifest.count !== files.length) problems.push(`${lineageId}: the manifest counts ${manifest.count} files, ${files.length} are declared`)
  let bytes = 0, lines = 0
  for (const e of manifest.files ?? []) {
    let text
    try { text = readFileSync(join(dir, e.file), 'utf8') } catch { problems.push(`${e.file}: listed but missing`); continue }
    if (text.includes('\r')) problems.push(`${e.file}: not stored with LF line endings`)
    if (pinOf(text) !== e.sha256) problems.push(`${e.file}: differs from the manifest`)
    if (sums.get(e.file) !== e.sha256) problems.push(`${e.file}: differs from SHA256SUMS`)
    if (e.version !== e.file.slice(0, 14)) problems.push(`${e.file}: the manifest gives another version`)
    bytes += Buffer.byteLength(text); lines += text.split('\n').length - 1
  }
  if (manifest.bytes !== bytes || manifest.lines !== lines) problems.push(`${lineageId}: the manifest's byte or line total is wrong`)
  return problems
}

/** The text of every `YYYYMMDDHHMMSS_name.sql` file of a directory whose version is after `lastBaselineVersion` (the newest revision's last), by file name, in order. */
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
 * @param {Map<string, string>} files  file name -> text: the files readIncrementalFiles returns and, once a revision has folded some, those readFoldedFiles returns
 * @param {Record<string, string>} pins file name -> SHA-256 of the LF-normalised text
 * @param {string} lastBaselineVersion the last version of the FIRST baseline revision: every incremental migration, folded or not, is after it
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
