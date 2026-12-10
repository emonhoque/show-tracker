// Strict command-line parsing for scripts/v1-import.mjs. Anything unknown, repeated, contradictory or malformed is refused.
// A flag takes no value, so `--commit false` can never be read as consent; consent is the bare flag `--commit`.
import { isAbsolute, relative, resolve } from 'node:path'

export class UsageError extends Error {}

const PLAN_OPTIONS = ['snapshot', 'artist-decisions', 'venue-decisions', 'member-mappings', 'artist-report']
const DB_OPTIONS = [...PLAN_OPTIONS, 'target', 'expect-target-id', 'as-of', 'out', 'private-out']

export const COMMANDS = {
  inventory: { options: ['snapshot', 'private-out'], flags: [] },
  plan: { options: [...PLAN_OPTIONS, 'out', 'private-out'], flags: ['allow-fixture'] },
  preflight: { options: DB_OPTIONS, flags: ['allow-fixture'] },
  'dry-run': { options: DB_OPTIONS, flags: ['allow-fixture'] },
  load: { options: DB_OPTIONS, flags: ['allow-fixture', 'commit'], required: ['commit'] },
  verify: { options: DB_OPTIONS, flags: ['allow-fixture'] },
}

/** @returns {{ command: string, opts: Record<string, string|true> }} */
export function parseCliArgs(argv) {
  const [command, ...rest] = argv
  const spec = COMMANDS[command]
  if (!spec) throw new UsageError(`Commands: ${Object.keys(COMMANDS).join(', ')}.`)
  const opts = {}
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) throw new UsageError('Unexpected argument (a value must follow its option).')
    const eq = token.indexOf('=')
    const name = token.slice(2, eq === -1 ? undefined : eq)
    if (name in opts) throw new UsageError(`--${name} is given twice.`)
    if (spec.flags.includes(name)) {
      if (eq !== -1) throw new UsageError(`--${name} is a flag and takes no value.`)
      opts[name] = true
    } else if (spec.options.includes(name)) {
      const value = eq !== -1 ? token.slice(eq + 1) : rest[i + 1]
      if (value === undefined || value === '' || (eq === -1 && value.startsWith('--'))) throw new UsageError(`--${name} needs a value.`)
      if (eq === -1) i++
      opts[name] = value
    } else {
      throw new UsageError(`--${name} is not an option of "${command}".`)
    }
  }
  if (!opts.snapshot) throw new UsageError('--snapshot <directory> is required.')
  for (const flag of spec.required ?? []) if (!opts[flag]) throw new UsageError(`"${command}" changes the target: add --${flag} to confirm, or use dry-run.`)
  if (spec.options.includes('target') && !opts.target) throw new UsageError('--target is required.')
  if (opts['as-of'] && Number.isNaN(Date.parse(opts['as-of']))) throw new UsageError('--as-of must be a timestamp.')
  return { command, opts }
}

/** Private diagnostics may be written only outside the repository, or under its git-ignored .local folder. */
export function assertPrivateOutLocation(dir, repoRoot) {
  const p = resolve(dir)
  const rel = relative(resolve(repoRoot), p)
  const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  const underLocal = rel === '.local' || rel.startsWith('.local\\') || rel.startsWith('.local/')
  if (inside && !underLocal) throw new UsageError('--private-out must be outside the repository (or under its git-ignored .local folder).')
}
