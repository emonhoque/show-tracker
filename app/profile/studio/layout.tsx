import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { OwnJournal } from '@/components/journal/JournalHost'
import { OwnStudio } from '@/components/studio/StudioHost'
import { redirectSignedOut } from '@/lib/auth/refusal-page'
import { sectionTitle } from '@/lib/page-title'
import { readStudioAccess } from '@/lib/studio/server/access.server'
import { readAsMember } from '@/lib/supabase/server'

export const metadata: Metadata = { title: sectionTitle('Studio') }

/** Every page of Studio: there is none while it is off for this member. Its routes and its table ask the same again themselves. */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const found = await readAsMember(({ supabase }) => readStudioAccess(supabase))
  if (!found.user) redirectSignedOut(found.supabase)
  if (found.value === 'off') notFound()
  return <OwnJournal member={found.user.id}><OwnStudio member={found.user.id}>{children}</OwnStudio></OwnJournal>
}
