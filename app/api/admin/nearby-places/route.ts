import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { findNearby, type NearbyFailure } from '@/lib/nearby/openrouteservice.server'
import { pointOf, readCoordinates } from '@/lib/venue-guide'

// Stations and parking near a venue, with minutes on foot (FT-0143, DEC-969): proposals for the guide form. For whoever may manage venues; it saves nothing,
// and the point is the one in the form, never anybody's own position.
const bodySchema = z.strictObject({ coordinates: z.string().max(300) })

const SORRY: Record<NearbyFailure, [number, string]> = {
  not_set_up: [503, 'The search is not set up here. Write the stations and parking yourself.'],
  busy: [503, 'Too many searches in a short time. Try again in a minute, or write them yourself.'],
  refused: [503, 'The map service refused: today’s free searches are used up, or its key is not accepted. Write them yourself.'],
  unavailable: [503, 'The map service did not answer. Try again, or write them yourself.'],
}

export async function POST(request: NextRequest) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)
    const read = readCoordinates(body.data.coordinates)
    if (!read.ok) return adminReply({ error: read.error }, 400)
    const [latitude, longitude] = read.value.split(', ')
    const result = await findNearby(pointOf({ latitude, longitude })!)
    if (!result.ok) { const [status, error] = SORRY[result.reason]; return adminReply({ error }, status) }
    return adminReply(result.found)
  } catch (error) {
    console.error('Error in POST /api/admin/nearby-places:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'The search failed. Write the stations and parking yourself.' }, 500)
  }
}
