import { onChange } from '@/lib/page-answers'
import { serverStudio } from './requests'
import { StudioStore } from './store'

// The Studio of the signed-in member, kept in this tab's memory while the application is open: a page of it that is opened again has everything at once,
// and a change that could not be sent yet is still sent after its page was left.

let own: { member: string; store: StudioStore } | null = null
export function ownStudio(member: string): StudioStore {
  if (own?.member !== member) {
    if (own) own.store.leave() // somebody else signed in: nothing of the last member is sent any more
    else onChange((pathname) => { if (touchesStudio(pathname)) own?.store.outdate() })
    own = { member, store: new StudioStore(serverStudio(member)) }
  }
  return own.store
}
/** The one there is already, for a page outside Studio. */
export const openStudio = (member: string): StudioStore | null => (own?.member === member ? own.store : null)

/** Changes elsewhere in the application after which the shows of Studio, or the artists it suggests, may be others. */
export const touchesStudio = (pathname: string) => /^\/api\/(?:rsvp|shows|show-import|series|artists|venues|admin|data-transfer|bucket-list)(?:\/|$)/.test(pathname)
