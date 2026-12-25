import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { DocumentTitle } from '@/components/DocumentTitle'
import { MemberProfileView } from '@/components/MemberProfileView'
import { uuidParam } from '@/lib/api-schemas'
import { readMemberProfile } from '@/lib/member-profile-read'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import '../../../shows/shows.css'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

// The tab names the member once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Member Profile' }

// Stable member URL keyed by account UUID (MAINT-01, DEC-137). It redirects to the canonical /member/[username]; a
// member who has not chosen a username yet is shown here directly, so links built before onboarding never break.
export default async function MemberById({ params }: { params: Promise<{ id: string }> }) {
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) notFound()

  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase, `/auth/login?next=${encodeURIComponent(`/member/id/${parsed.data}`)}`)

  const { data: profile, error } = await supabase.from('profiles').select('username').eq('id', parsed.data).maybeSingle()
  if (error) throw new Error('Could not load this member')
  if (!profile) notFound()
  if (profile.username) redirect(`/member/${profile.username}`)

  const result = await readMemberProfile(supabase, parsed.data, new Date(), user.id)
  if (result.status === 'missing') notFound()
  if (result.status === 'error') throw new Error('Could not load this member')
  const displayName = result.data.profile.displayName.trim()
  return (
    <>
      {displayName && <DocumentTitle page="Member Profile" name={displayName} />}
      <MemberProfileView data={result.data} isOwner={user.id === parsed.data} />
    </>
  )
}
