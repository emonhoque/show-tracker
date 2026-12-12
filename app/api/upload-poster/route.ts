import { NextRequest } from 'next/server'
import { handleImageUpload } from '@/lib/upload-route.server'

// Shows, series, artist and venue artwork. Shared handler: lib/upload-route.server.ts.
export async function POST(request: NextRequest) {
  return handleImageUpload(request, 'poster')
}
