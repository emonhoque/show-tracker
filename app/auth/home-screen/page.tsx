import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { safeNextPath } from '@/lib/auth/redirect'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { HomeScreenStep } from './HomeScreenStep'

// The last, optional part of setting up on an iPhone or iPad (DEC-827): notifications and an offline Concert Day exist only in the
// installed app. The welcome belongs to whichever opens next, so a member who adds the app meets it there. Setup itself is already saved.
export const metadata: Metadata = { title: 'Add to Home Screen' }

export default async function HomeScreen({ searchParams }: PageProps<'/auth/home-screen'>) {
  const { user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')
  const { next } = await searchParams
  return <HomeScreenStep next={safeNextPath(typeof next === 'string' ? next : null)} />
}
