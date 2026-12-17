// Where database tests install a database from, and where they read the historical migration files.
//
// There are two installation lineages (docs: supabase/README.md, supabase/migration-archive/chain-001/README.md):
//   chain-001   the 41 historical migrations 20261205000000 to 20261211140000, applied to hosted development one by one;
//   baseline-r1 the consolidated baseline (three files) that replaces them for NEW databases.
// Until the cutover the 41 files are the active migrations (supabase/migrations) and the baseline waits in supabase/baseline. After
// the cutover the baseline files are the active migrations and the 41 files are read from supabase/migration-archive/chain-001, so
// every test that reads a historical file or replays the upgrade path goes through this module and survives the move unchanged.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
 * `supabase db reset` would), `chain` (the 41 historical files), `baseline` (the consolidated baseline), or a directory path.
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
