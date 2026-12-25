import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { DocumentTitle } from '@/components/DocumentTitle'
import { MemberProfileView } from '@/components/MemberProfileView'
import { readMemberProfile } from '@/lib/member-profile-read'
import { readAsMember } from '@/lib/supabase/server'
import { USERNAME_PATTERN } from '@/lib/username'
import '../../shows/shows.css'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

// The tab names the member once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Member Profile' }

// Canonical member profile URL (MAINT-01, Phase 6A, DEC-137). Signed-in members only (proxy.ts redirects anyone else).
// The registry records every username a member has held, each for that member alone, so an old username redirects to
// the member's current one and can never lead to a different person. Lookups are case-insensitive.
export default async function MemberByUsername({ params }: { params: Promise<{ username: string }> }) {
  const raw = decodeURIComponent((await params).username)
  const username = raw.toLowerCase()
  if (!USERNAME_PATTERN.test(username)) notFound()
  if (raw !== username) redirect(`/member/${username}`)

  // Whose name it is, asked beside the check of the session and looked at only once that has passed. The profile waits for both.
  const answer = await readAsMember(async (session) => session.supabase.from('member_usernames').select('user_id').eq('username', username).maybeSingle())
  if (!answer.user) redirectSignedOut(answer.supabase, `/auth/login?next=${encodeURIComponent(`/member/${username}`)}`)
  const { supabase, user, value: { data: claim, error } } = answer
  if (error) throw new Error('Could not load this member')
  // A retired username (its account was removed, MIG-059) belongs to nobody: there is no profile to show.
  if (!claim || !claim.user_id) notFound()

  const result = await readMemberProfile(supabase, claim.user_id, new Date(), user.id)
  if (result.status === 'missing') notFound()
  if (result.status === 'error') throw new Error('Could not load this member')
  const current = result.data.profile.username
  if (current !== username) redirect(current ? `/member/${current}` : `/member/id/${claim.user_id}`)

  const displayName = result.data.profile.displayName.trim()
  return (
    <>
      {displayName && <DocumentTitle page="Member Profile" name={displayName} />}
      <MemberProfileView data={result.data} isOwner={user.id === claim.user_id} />
    </>
  )
}
