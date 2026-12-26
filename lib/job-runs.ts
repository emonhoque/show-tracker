// The shared list of scheduled runs (public.job_runs) as administrators read it. Pure and client-safe: counts and the names
// of steps, never a member or any content.

export const JOB_NAMES = { notifications: 'Notifications', 'apple-music-releases': 'Apple Music', 'artist-pictures': 'Artist pictures' } as const
export type JobName = keyof typeof JOB_NAMES
/** The two jobs called every five minutes; artist pictures are read once a day. */
export type FrequentJob = Exclude<JobName, 'artist-pictures'>
export const JOB_CALLS_PER_DAY = 288

export interface LedgerRun {
  job: JobName
  status: 'running' | 'succeeded' | 'failed' | 'skipped'
  started_at: string
  finished_at: string | null
  error_code: string | null
  /** What the run did, by name; only what is not zero. */
  counts: Record<string, number>
  failed_steps: string[]
}

const STATUSES = ['running', 'succeeded', 'failed', 'skipped']
const text = (value: unknown) => (typeof value === 'string' ? value : null)

/** Field by field, so nothing else in a stored summary can reach a screen. */
export function ledgerRun(row: unknown): LedgerRun | null {
  if (!row || typeof row !== 'object') return null
  const { job, status, started_at, finished_at, error_code, summary } = row as Record<string, unknown>
  if (typeof job !== 'string' || !Object.hasOwn(JOB_NAMES, job) || !STATUSES.includes(status as string) || typeof started_at !== 'string') return null
  const stored = summary && typeof summary === 'object' ? summary as Record<string, unknown> : {}
  const counts = Object.fromEntries(Object.entries(stored).filter(([key, value]) => key !== 'failed_steps' && /^[a-z_]{1,40}$/.test(key) && typeof value === 'number' && value !== 0)) as Record<string, number>
  const steps = Array.isArray(stored.failed_step_names) ? stored.failed_step_names.filter((step): step is string => typeof step === 'string' && /^[a-z_]{1,40}$/.test(step)) : []
  return { job: job as JobName, status: status as LedgerRun['status'], started_at, finished_at: text(finished_at), error_code: text(error_code), counts, failed_steps: steps }
}

/** One list of runs, newest first, each once. */
export function mergeRuns(...lists: LedgerRun[][]): LedgerRun[] {
  const byKey = new Map(lists.flat().map((run) => [`${run.job} ${run.started_at}`, run]))
  return [...byKey.values()].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
}

/** What a run did, in words: "reminders created 3, send sent 3", "Failed: plan", "Nothing to do". */
export function runWords(run: LedgerRun): string {
  if (run.status === 'running') return 'Running'
  const counts = Object.entries(run.counts).map(([name, count]) => `${name.replaceAll('_', ' ')} ${count}`).join(', ')
  if (run.status === 'failed') {
    const why = run.failed_steps.length ? run.failed_steps.join(', ') : run.error_code?.replaceAll('_', ' ') ?? 'no reason recorded'
    return `Failed: ${why}${counts ? ` · ${counts}` : ''}`
  }
  if (run.status === 'skipped') return `Skipped: ${run.error_code?.replaceAll('_', ' ') ?? 'no reason recorded'}`
  return counts || 'Nothing to do'
}
