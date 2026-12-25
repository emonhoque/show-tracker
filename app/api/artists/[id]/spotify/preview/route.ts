import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { previewRequestSchema, previewSpotifyArtist } from '@/lib/artist-link-preview'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Who a pasted Spotify link, URI or ID names, shown before anything is saved. Any signed-in member may ask (the same people who
// may link, MIG-081). Nothing is written. Only the 22-character ID read out of the pasted text is sent to Spotify, through the
// existing artist client: the pasted text itself is never requested, so no address a caller types can be fetched.
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return reply({ error: 'Invalid artist ID' }, 400)
    const body = previewRequestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return reply({ error: 'Paste a Spotify artist link or ID.' }, 400)

    const result = await previewSpotifyArtist(supabase, id.data, body.data.input)
    if (!result.ok) {
      const { status, ...rest } = result
      const response = reply(rest, status)
      if (status === 429 && result.retry_after) response.headers.set('Retry-After', String(result.retry_after))
      return response
    }
    return reply({ preview: result.preview })
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/spotify/preview:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}
