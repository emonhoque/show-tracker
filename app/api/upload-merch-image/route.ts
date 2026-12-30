import { NextRequest } from 'next/server'
import { handleImageUpload } from '@/lib/upload-route.server'
import { whileOn } from '@/lib/feature-gate.server'

// Merchandise photos. Shared handler: lib/upload-route.server.ts.
export const POST = whileOn('merch', async function (request: NextRequest) {
  return handleImageUpload(request, 'merch')
})
