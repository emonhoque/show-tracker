// The member's own corrections: reading them and withdrawing a pending one (V2.3.6, FT-0408).
import { failureText } from '@/lib/failure-text'
import type { OwnCorrection } from '@/lib/corrections'

const COULD_NOT = 'Could not withdraw this. Try again.'

export async function readOwnCorrections(signal?: AbortSignal): Promise<OwnCorrection[]> {
  const response = await fetch('/api/corrections', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('load')
  return (await response.json() as { corrections: OwnCorrection[] }).corrections
}

/** Null once it is withdrawn, otherwise why it is not. */
export async function withdrawCorrection(id: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/corrections/${id}`, { method: 'DELETE' })
    if (response.ok) return null
    return (await response.json().catch(() => ({})) as { error?: string }).error || COULD_NOT
  } catch (caught) { return failureText(caught, COULD_NOT) }
}
