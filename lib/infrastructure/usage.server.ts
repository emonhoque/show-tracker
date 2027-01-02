import 'server-only'
import { list } from '@vercel/blob'
import { BlobTargetError, getBlobWriteTarget, storeProblem, withinStoreLimit } from '@/lib/blob-store.server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { INFRASTRUCTURE, type InfrastructureId, type InfrastructureReading, type InfrastructureUsage } from './figures'
import { readMeters } from './supabase.server'

const DAYS = 30
/** Listing counts as an operation of the store for each thousand files, so it stops well before it could matter. */
const PAGE = 1000, MOST_PAGES = 20
/** Pressing the button again and again, or two administrators at once, asks the providers once. */
const KEPT_MS = 60_000

const none = (why: Extract<InfrastructureReading, { state: 'unavailable' }>['why']): InfrastructureReading => ({ state: 'unavailable', why })

/** Adds up the files the picture store lists, with the key the application has for its uploads anyway. A list that breaks off gives no number. */
export async function readPictureStore(): Promise<InfrastructureReading> {
  try {
    const { credentials } = getBlobWriteTarget()
    let bytes = 0, files = 0, cursor: string | undefined
    for (let page = 0; page < MOST_PAGES; page++) {
      const answer = await withinStoreLimit((abortSignal) => list({ ...credentials, abortSignal, limit: PAGE, cursor }), 8000)
      for (const { size } of answer.blobs) { if (!Number.isSafeInteger(size) || size < 0) return none('unreadable'); bytes += size; files++ }
      if (!answer.hasMore) return { state: 'read', kind: 'now', quantity: bytes / 1e6, unit: 'MB', files, course: [] }
      if (!answer.cursor || answer.cursor === cursor) return none('unreadable')
      cursor = answer.cursor
    }
    return none('unreadable')
  } catch (error) {
    if (error instanceof BlobTargetError) return none('not_set_up')
    const problem = storeProblem(error)
    return none(problem === 'credentials' ? 'refused' : problem === 'rate_limited' ? 'rate_limited' : 'no_answer')
  }
}

async function read(now: Date): Promise<InfrastructureUsage> {
  const demo = isDemoMode()
  const meters = INFRASTRUCTURE.flatMap(({ source }) => (typeof source === 'object' ? [source.meter] : []))
  const [supabase, store] = demo ? [{}, none('demo')] : await Promise.all([readMeters(meters, { now, days: DAYS }), readPictureStore()])
  const figures = Object.fromEntries(INFRASTRUCTURE.map(({ id, source }) => [id,
    source === 'none' ? none(demo ? 'demo' : 'no_interface') : source === 'store' ? store : (supabase as Record<string, InfrastructureReading>)[source.meter] ?? none(demo ? 'demo' : 'unreadable'),
  ])) as Record<InfrastructureId, InfrastructureReading>
  return { read_at: now.toISOString(), days: DAYS, figures }
}

let kept: { at: number; answer: Promise<InfrastructureUsage> } | null = null
/** Asked only when an administrator opens the page or reads again. Nothing is stored: the course over time is the provider's own. */
export function readInfrastructure(now = new Date()): Promise<InfrastructureUsage> {
  if (!kept || now.getTime() - kept.at >= KEPT_MS) {
    const answer = read(now)
    kept = { at: now.getTime(), answer }
    answer.catch(() => { kept = null })
  }
  return kept.answer
}
