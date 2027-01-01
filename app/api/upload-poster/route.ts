import { NextRequest } from 'next/server'
import { uploadKind } from '@/lib/blob-paths'
import { handleImageUpload } from '@/lib/upload-route.server'

/**
 * Pictures of what everybody shares: `?kind=` says of what (lib/blob-paths.ts), and no other is taken. Without it, the poster of a show, which is also what a
 * page opened before there were kinds sends. Merchandise has a route of its own, because it is a feature that can be off. Shared handler:
 * lib/upload-route.server.ts.
 */
export async function POST(request: NextRequest) {
  const named = new URL(request.url).searchParams.getAll('kind')
  const kind = named.length > 1 ? null : uploadKind(named[0] ?? 'poster')
  return handleImageUpload(request, kind === 'merch' ? null : kind)
}
