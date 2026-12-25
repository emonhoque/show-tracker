// Where database tests install a database from, and where they read a migration file that may have moved.
//
// The lineages are declared in supabase/lineages.json (docs: supabase/README.md):
//   chain-001    the 41 historical migrations 20261205000000 to 20261211140000, archived;
//   baseline-r1  three files and the 55 incremental migrations folded into revision r2, archived: production and hosted development hold these;
//   baseline-r2  the newest revision, three files in supabase/migrations, which every NEW database installs.
// A test that reads a historical, superseded or folded file goes through this module, so it survives the next consolidation unchanged.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baselinesOf, fileLocations, incrementalSequence, loadLineages, newestBaseline } from '../../../scripts/lib/migration-lineage.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
export const ACTIVE_DIR = join(ROOT, 'supabase/migrations')
export const BASELINE_STAGING_DIR = join(ROOT, 'supabase/baseline')
export const CHAIN_ARCHIVE_DIR = join(ROOT, 'supabase/migration-archive/chain-001')
export const FIRST_CHAIN_FILE = '20261205000000_v2_baseline.sql'
export const BASELINE_FILE = /^\d{14}_baseline_r\d+_(schema|logic|security)\.sql$/

/** The directory that holds the 41 historical files: the active directory before the cutover, the archive after it. */
export const chainDir = () => (existsSync(join(ACTIVE_DIR, FIRST_CHAIN_FILE)) ? ACTIVE_DIR : CHAIN_ARCHIVE_DIR)
/** The directory that holds the baseline files: its staging directory before the cutover, the active directory after it. */
export const baselineDir = () => (existsSync(BASELINE_STAGING_DIR) && readdirSync(BASELINE_STAGING_DIR).some((f) => BASELINE_FILE.test(f)) ? BASELINE_STAGING_DIR : ACTIVE_DIR)

/**
 * The directory a fresh database is installed from. ST_MIGRATION_SOURCE: `active` (default: whatever supabase/migrations holds, as
 * `supabase db reset` would), `chain` (the 41 historical files), `baseline` (the consolidated baseline), or a directory path
 * (supabase/migration-archive/baseline-r1 builds the database that production has).
 */
export function installDir(env = process.env) {
  const source = env.ST_MIGRATION_SOURCE
  if (!source || source === 'active') return ACTIVE_DIR
  if (source === 'chain') return chainDir()
  if (source === 'baseline') return baselineDir()
  return resolve(source)
}

/** A historical migration file (one of the 41), read from wherever it currently lives. */
export const chainFile = (name) => join(chainDir(), name)
export const chainText = (name) => readFileSync(chainFile(name), 'utf8')
/** The same file as a repository-relative path with forward slashes, for tests that read sources relative to the repository root. */
export const chainRel = (name) => relative(ROOT, chainFile(name)).split('\\').join('/')

const lineages = loadLineages()
const active = () => readdirSync(ACTIVE_DIR).filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > newestBaseline(lineages)[1].versions.at(-1)).sort()

/** Any migration file of the project, by name, as a repository-relative path: active, folded into a later revision, or historical. */
export function migrationRel(name) {
  const path = fileLocations(lineages, active()).get(name)
  if (!path) throw new Error(`${name} is in no declared lineage and not in supabase/migrations`)
  return path
}
export const migrationText = (name) => readFileSync(join(ROOT, migrationRel(name)), 'utf8')
/** Every incremental migration since the first baseline revision, folded or active, in order. */
export function incrementalNames() {
  const byVersion = new Map([...fileLocations(lineages, active()).keys()].map((f) => [f.slice(0, 14), f]))
  return incrementalSequence(baselinesOf(lineages)[0][0], lineages, active().map((f) => f.slice(0, 14))).map((v) => byVersion.get(v))
}
/** What a database built from the first baseline revision has applied when it is up to date (production and hosted development), in order. */
export const upgradeNames = () => [...baselinesOf(lineages)[0][1].files, ...incrementalNames()]
/** Every migration file since the first baseline revision: the upgrade path, and the files of the later revisions. */
export const migrationNames = () => [...new Set([...upgradeNames(), ...baselinesOf(lineages).flatMap(([, l]) => l.files)])].sort()
/** The directory a baseline revision's files are in: the active one for the newest, its archive for a superseded one. */
export const revisionDir = (id) => (id === newestBaseline(lineages)[0] ? baselineDir() : join(ROOT, lineages.lineages[id].archive))
