import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { appleTypeLabel } from '@/lib/apple-music-release'
import { readReleaseForMatching, searchReleaseCandidates } from '@/lib/release-apple-music.server'

// MAINT-21 (21E): "Find on Apple Music" for one release. Whoever may manage releases. Asks Apple (interactive share of the shared
// budget; 429 with retry_after when it is used up) with the same queries and the same scoring as automatic matching, and
// returns every candidate with its score, why it would not be linked automatically, and which one automatic matching would
// choose. Nothing is written: the person links a candidate with POST /api/releases/[id]/apple-music.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('releases.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid release ID' }, 400)
    const read = await readReleaseForMatching(session.supabase, id.data)
    if (!read.ok) return adminReply({ error: read.error }, read.status)

    const result = await searchReleaseCandidates(session.supabase, read.release)
    if (result.status === 'interrupted') return adminReply({ error: 'Apple Music could not be reached. Try again.' }, 502)
    if (result.status === 'failed' && result.decision.candidates.length === 0) {
      const { status, ...rest } = result.failure
      const response = adminReply(rest, status)
      if (status === 429 && result.failure.retry_after) response.headers.set('Retry-After', String(result.failure.retry_after))
      return response
    }
    const best = result.decision.best?.candidate
    return adminReply({
      decision: result.decision.decision,
      partial: result.status === 'failed',
      candidates: result.decision.candidates.slice(0, 20).map((scored) => ({
        ...scored.candidate,
        type_label: appleTypeLabel(scored.candidate),
        score: scored.score,
        rejected: scored.rejected,
        notes: scored.notes,
        recommended: best !== undefined && best.kind === scored.candidate.kind && best.id === scored.candidate.id,
      })),
    })
  } catch (error) {
    console.error('Error in GET /api/releases/[id]/apple-music/search:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Apple Music search failed' }, 500)
  }
}
