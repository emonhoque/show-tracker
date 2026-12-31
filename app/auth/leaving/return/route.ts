import { NextResponse, type NextRequest } from 'next/server'
import { accountHolder } from '@/lib/accounts/holder.server'
import { publicOrigin } from '@/lib/auth/public-origin'

/**
 * A member whose deletion was stopped, by an administrator or in another tab, while this browser's token still says "leaving": the proxy would send
 * them back to that page. The session gets a new token here, and they go Home. When it cannot, it ends, so that nobody goes in a circle.
 */
export async function GET(request: NextRequest) {
  const to = (path: string) => NextResponse.redirect(new URL(path, publicOrigin(request)))
  const holder = await accountHolder()
  if (!holder.user) return to('/auth/login')
  if (holder.leaving) return to('/auth/leaving')
  const { error } = await holder.supabase.auth.refreshSession()
  if (!error) return to('/')
  await holder.supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  return to('/auth/login')
}
