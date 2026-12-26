// The browser's side of the posters a member chose for a Recap (FT-0400). Losing either answer costs nothing but the memory of it.
import { keptPosters, type KeptPosters } from '@/lib/artwork/recap/selection'

const address = (recap: string) => `/api/profile/recap-posters?recap=${recap}`

/** The choice kept for one Recap, or null when there is none or it cannot be read. */
export async function readRecapPosters(recap: string): Promise<KeptPosters | null> {
  try {
    const response = await fetch(address(recap), { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    return response.ok ? keptPosters((await response.json() as { choice?: unknown }).choice) : null
  } catch {
    return null
  }
}

// One after the other, so the newest choice is the one that stays.
let last: Promise<unknown> = Promise.resolve()

/** Keeps a choice for one Recap, or forgets it. False when it could not be saved. */
export function saveRecapPosters(recap: string, choice: KeptPosters | null): Promise<boolean> {
  const save = async () => {
    try {
      return (await fetch(address(recap), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice }) })).ok
    } catch {
      return false
    }
  }
  const turn = last.then(save)
  last = turn
  return turn
}
