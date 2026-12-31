// Whether a push to main may name a pull request's run as its proof instead of running everything again (V-01).
//
// A run proves a tree, not a commit: the gate of a pull request run writes the tree it tested into the name of one of its own steps
// (the jobs API returns step names; nothing else a run leaves can be read back without another action). The push is proven only when
// every condition below holds. Any doubt, missing answer or error means everything runs. Pure judgement; scripts/test.mjs fetches.
import { requiredSuites, JOBS } from './ci-checks.mjs'

export const MAX_AGE_DAYS = 14
export const GATE_JOB = 'Types, lint, tests, artwork, build'
export const AUTH_JOB = 'Real-Auth suite (throwaway local stack)'
export const AUTH_STEP = 'Real-Auth checks and ACL guard'
export const proofStep = (scope, tree) => `Proof of this run: ${scope} ${tree}`

/**
 * What the gate of a run may claim. `full`: every suite CI has ran; only the artwork check may have been left out, and only by the
 * rule that owes it when what the pictures are drawn from changed. Anything narrowed is `narrowed` and is never reused.
 */
export function scopeOf(needs) {
  const suites = requiredSuites(Object.keys(JOBS).map((name) => needs?.[name]?.outputs?.answer))
  return ['fast', 'db', 'build', 'auth'].every((name) => suites[name]) ? 'full' : 'narrowed'
}

/**
 * @param {{ sha: string, tree: string, now: number, pulls: object[], runs: object[], jobs: (run: object) => object[] }} input `sha`
 *   and `tree` of the pushed commit; `pulls` of that commit; `runs` of the pull request's last commit.
 * @returns {{ proven: boolean, reason: string, run?: object }}
 */
export function judgeReuse({ sha, tree, now, pulls, runs, jobs }) {
  const no = (reason) => ({ proven: false, reason })
  if (!/^[0-9a-f]{40}$/.test(sha ?? '') || !/^[0-9a-f]{40}$/.test(tree ?? '')) return no('the pushed commit or its tree is unknown')
  const merged = (pulls ?? []).filter((pull) => pull.merged_at && pull.base?.ref === 'main' && pull.merge_commit_sha === sha)
  if (merged.length !== 1) return no(`${merged.length} merged pull requests end in this commit, not one`)
  const head = merged[0].head?.sha
  const candidates = (runs ?? []).filter((run) => run.path === '.github/workflows/ci.yml' && run.event === 'pull_request' && run.head_sha === head)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  const run = candidates[0] // only the newest: an older success does not outlive a later failure
  if (!run) return no('the pull request has no CI run')
  if (run.status !== 'completed' || run.conclusion !== 'success') return no(`its newest run is ${run.status}/${run.conclusion}`)
  const age = (now - Date.parse(run.created_at)) / 864e5
  if (!(age >= 0 && age <= MAX_AGE_DAYS)) return no(`its newest run is not from the last ${MAX_AGE_DAYS} days`)
  const found = jobs(run) ?? []
  const job = (name) => found.find((candidate) => candidate.name === name)
  const step = (name, stepName) => job(name)?.steps?.find((candidate) => candidate.name === stepName)
  for (const name of [GATE_JOB, AUTH_JOB]) if (job(name)?.conclusion !== 'success') return no(`the check "${name}" did not succeed`)
  if (step(AUTH_JOB, AUTH_STEP)?.conclusion !== 'success') return no('the run did not run the real-Auth suite')
  if (step(GATE_JOB, proofStep('full', tree))?.conclusion !== 'success') return no('the run did not prove exactly this tree with every suite')
  return { proven: true, reason: `run ${run.id} of pull request #${merged[0].number} proved this exact tree`, run }
}
