import { isNewMember } from '@/lib/introduction'
import type { OwnAccount } from '@/lib/own-account'

/**
 * The optional account checklist on Home (FT-0018). A short, calm list of genuinely unfinished optional profile items for
 * a member. Everything required at setup (display name, username, appearance) is deliberately absent. It never blocks
 * anything, shows no progress figure, and the member can close it for good: the closing is stored on the account
 * (member_preferences.account_checklist_dismissed_at), never in the browser. Items are derived from the profile each time,
 * so nothing is stored per item and a finished item simply disappears.
 */
export type ChecklistItemId = 'photo' | 'bio' | 'history'
export interface ChecklistItem { id: ChecklistItemId; label: string; href: string }

/** Both optional items are edited in Settings → Account. */
const ACCOUNT_SETTINGS = '/profile/settings'

/** Where the subscription is made and explained. */
const CALENDAR_SETTINGS = '/profile/settings/calendar'

/** The optional history page (V2.2, DEC-733): offered only to a member with no answer of Going yet. Never a prerequisite for anything. */
const HISTORY_PAGE = '/shows/history'

export function checklistItems(profile: { avatar_url?: string | null; bio?: string | null } | null, hasHistory = true): ChecklistItem[] {
  if (!profile) return []
  const items: ChecklistItem[] = []
  if (!profile.avatar_url) items.push({ id: 'photo', label: 'Add a profile photo', href: ACCOUNT_SETTINGS })
  if (!profile.bio?.trim()) items.push({ id: 'bio', label: 'Write a short bio', href: ACCOUNT_SETTINGS })
  if (!hasHistory) items.push({ id: 'history', label: 'Add the past shows you went to', href: HISTORY_PAGE })
  return items
}

/**
 * Getting started (FT-0380): a new member's list at the top of Home, in place of the line at its foot and closed by the same choice. A
 * finished item stays, ticked, until all of them are. `Turn on notifications` is added by the browser, which alone knows the device. The
 * calendar subscription (FT-0399) is an offer among them: it never keeps the list on Home by itself (`optional`).
 */
export interface StartItem { id: 'going' | 'calendar' | 'history' | 'photo'; label: string; href: string; done: boolean; optional?: true }

/** Null: Home could not read it, so its item is left out rather than shown as unfinished. */
export interface StartFacts { going: boolean | null; history: boolean | null; /** A calendar subscription exists; null too where none can be made. */ calendar?: boolean | null }

export function startItems(profile: { avatar_url?: string | null } | null, facts: StartFacts): StartItem[] {
  return [
    ...(facts.going === null ? [] : [{ id: 'going' as const, label: 'Say Going to a show', href: '/shows', done: facts.going }]),
    ...(typeof facts.calendar !== 'boolean' ? [] : [{ id: 'calendar' as const, label: 'Put your shows in your calendar', href: CALENDAR_SETTINGS, done: facts.calendar, optional: true as const }]),
    ...(facts.history === null ? [] : [{ id: 'history' as const, label: 'Add the shows you’ve already been to', href: HISTORY_PAGE, done: facts.history }]),
    ...(profile ? [{ id: 'photo' as const, label: 'Add a photo', href: ACCOUNT_SETTINGS, done: Boolean(profile.avatar_url) }] : []),
  ]
}

/** `start` is null for a member who finished onboarding before Getting started existed; a new member who closed it has an empty one. */
export interface HomeChecklist { items: ChecklistItem[]; start: StartItem[] | null }

/**
 * What Home shows: the unfinished items, or none when the member closed the checklist or has nothing left. Throws on a read
 * failure so the caller can treat it as "show nothing" (a checklist is never worth an error panel). It asks for nothing itself:
 * `own` is the member's own account, `anyGoing` whether they ever answered Going, and `facts`, awaited for a new member only, what Home
 * reads anyway. `calendar` is the one read made for the list itself, so it starts only for a new member who still has it.
 */
export async function readAccountChecklist(own: Promise<OwnAccount>, anyGoing: Promise<boolean>, facts?: Promise<StartFacts>, calendar?: () => Promise<boolean | null>): Promise<HomeChecklist> {
  anyGoing.catch(() => {}) // awaited below, and only when it matters
  const { profile, preferences } = await own
  // Not claimed yet: the welcome is about to open over this Home, which is what the member sees when it closes.
  const claimed = preferences?.introduction_claimed_at
  const isNew = facts !== undefined && (!claimed || isNewMember(claimed))
  if (preferences?.account_checklist_dismissed_at) return { items: [], start: isNew ? [] : null }
  if (isNew) {
    const [known, subscribed] = await Promise.all([facts, calendar?.().catch(() => null)])
    return { items: [], start: startItems(profile, { ...known, calendar: subscribed }) }
  }
  // A failed history read is treated as "has some": the offer is optional and never worth an error.
  return { items: checklistItems(profile, await anyGoing.catch(() => true)), start: null }
}
