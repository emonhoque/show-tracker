import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { readMyFeatures } from '@/lib/feature-access.server'
import { readCards, type CardSummary } from '@/lib/journal/server/cards.server'
import { listCreations, type CreationRef } from '@/lib/studio/server/creations.server'

// What the signed-in member made in the Journal and in Studio, for "Your data" in Settings (V2.3.6): it can be downloaded and deleted also while an
// administrator has the feature off for them. Read on their own session, under the row-level security of both.
export const dynamic = 'force-dynamic'

export interface KeptData {
  /** `off`: the member does not have the feature, so this is the only place where it can be deleted. */
  journal: { off: boolean; cards: CardSummary[] }
  stubs: { off: boolean; creations: CreationRef[] }
  festivals: { off: boolean; creations: CreationRef[] }
}

export async function GET() {
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const [access, cards, creations] = await Promise.all([readMyFeatures(supabase), readCards(supabase, user.id), listCreations(supabase, user.id)])
    const of = (kind: CreationRef['kind']) => creations.filter((one) => one.kind === kind)
    return reply({
      journal: { off: access.journal === 'off', cards },
      stubs: { off: access.ticket_stubs === 'off', creations: of('stub') },
      festivals: { off: access.dream_festivals === 'off', creations: of('festival') },
    } satisfies KeptData)
  } catch (error) {
    console.error('Error in GET /api/profile/kept:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not read what is kept.' }, 500)
  }
}
