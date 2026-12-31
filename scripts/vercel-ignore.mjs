// Vercel's "Ignored Build Step" (`ignoreCommand` in vercel.json, which replaces the command in the dashboard). Exit 0 skips
// the build, exit 1 builds. On Vercel Hobby a rollback reaches only the deployment before the current one, so a push that
// cannot change the application must not make a deployment (DEC-659, DR-564). On any doubt it builds.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Files no build reads. `supabase/` is left out on purpose: a release with a migration is checked live by its commit.
const UNBUILT = [/^tests\//, /^\.github\//, /^gateway\//, /^(README|CONTRIBUTING|SECURITY)\.md$/, /^LICENSE$/]

const changedSince = (previous) =>
  execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', previous, 'HEAD'], { encoding: 'utf8' }).split('\0').filter(Boolean)

/** True when this push needs no build. */
export function skips(env, changed = changedSince) {
  const branch = env.VERCEL_GIT_COMMIT_REF ?? ''
  if (branch === 'demo-release') return false
  if (branch !== 'main' && !branch.startsWith('preview/')) return true
  // The last successful deployment of this branch; empty for its first one.
  const previous = env.VERCEL_GIT_PREVIOUS_SHA ?? ''
  if (!/^[0-9a-f]{40}$/.test(previous)) return false
  let files
  try { files = changed(previous) } catch { return false } // not in the shallow clone
  // No difference at all is a redeploy of the same commit, such as after a rotated value: that one builds.
  return files.length > 0 && files.every((file) => UNBUILT.some((pattern) => pattern.test(file)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(skips(process.env) ? 0 : 1)
