/*
 * All tabs of a browser share one session, so a page made for one member can send its request with the session of the member who signed in
 * after them. Every request of a page therefore names the member the page was made for (lib/page-answers.tsx), and the proxy compares the
 * name with the member of the verified session before anything runs (lib/supabase/proxy.ts). The name proves nothing about who asks and
 * grants nothing: it can only stop a request. The browser's own check (lib/member-session.ts) is quicker, but it needs storage and a page
 * that has heard of the change.
 *
 * A request without the name comes from a page of before 2.3.7, a form sent without script or a document being opened, and goes on.
 * What changes the account itself asks for the name (lib/auth/page-member.server.ts).
 */
export const PAGE_MEMBER_HEADER = 'x-show-tracker-member'
/** On the refusal only: tells it from every other answer. Not 401, which would end the session of the member who is signed in. */
export const OTHER_MEMBER_HEADER = 'x-show-tracker-other-member'

export const OTHER_MEMBER_TEXT = 'Someone else is signed in on this device now. Nothing was changed. Reload the page.'

export const isForAnotherMember = (headers: Headers, member: string): boolean => {
  const named = headers.get(PAGE_MEMBER_HEADER)
  return named !== null && named !== member
}
