import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { OwnJournal } from '@/components/journal/JournalHost'
import { redirectSignedOut } from '@/lib/auth/refusal-page'
import { readJournalAccess } from '@/lib/journal/server/access.server'
import { sectionTitle } from '@/lib/page-title'
import { readAsMember } from '@/lib/supabase/server'

export const metadata: Metadata = { title: sectionTitle('Journal') }

/** Every page of the Journal: there is none while it is off for this member. Its routes and its tables ask the same again themselves. */
export default async function JournalLayout({ children }: { children: React.ReactNode }) {
  const found = await readAsMember(({ supabase }) => readJournalAccess(supabase))
  if (!found.user) redirectSignedOut(found.supabase)
  if (found.value === 'off') notFound()
  return <OwnJournal member={found.user.id}>{children}</OwnJournal>
}
