// Feature Usage (FT-0412): the one list of what the page can tell, and what it cannot. Client-safe.
//
// `RECORDED` are the figures public.admin_feature_usage() counts (MIG-192), from records that exist for another reason. `UNRECORDED` leave no record: the page names
// them as not available, so that nobody takes their absence for "nobody uses it". Nothing is collected for them.
//
// A later feature is one entry here, and, when it leaves records, a line in `figure` and one in `counted` of that function. The page, its filters and its sorting stay
// as they are. tests/administration/feature-usage.test.mjs fails on a feature of Access Management that has no entry, and on a figure only one of the two lists knows.
import type { AvailableFeature } from '@/lib/feature-access'
import type { FeatureId } from '@/lib/features'

export const USAGE_CATEGORIES = { shows: 'Shows', personal: 'Personal records', creative: 'Creative', app: 'App and alerts' } as const
export type UsageCategory = keyof typeof USAGE_CATEGORIES

/** created: when a record was made. changed: only its last change is known. none: no date at all. As in the database function. */
export type Dated = 'created' | 'changed' | 'none'

interface Entry { id: string; label: string; category: UsageCategory; /** Its switch in Access Management: who may use it. Without one every member may. */ feature?: AvailableFeature }
export interface Recorded extends Entry {
  /** What one record is, for one and for several. */
  counts: readonly [one: string, many: string]
  /** What counts as using it, in one sentence. */
  about: string
  dated: Dated
  /** Its name among what members can hide (lib/features.ts). */
  hides?: FeatureId
  /** What the figure cannot tell, where that would mislead. */
  limit?: string
  /** It follows from something else, so having it is no use of a feature and has no share. */
  follows?: true
}
export interface Unrecorded extends Entry { /** Why nothing is known. */ why: string }

const ON_DEVICE = 'It happens on the member’s device and leaves no record.'
const NOTHING_KEPT = 'The server answers the request and keeps nothing about it.'

export const RECORDED = [
  { id: 'answers', label: 'RSVPs', category: 'shows', counts: ['answer', 'answers'], about: 'Going, Maybe or Not going to a show.', dated: 'changed' },
  { id: 'attended', label: 'Attendance', category: 'shows', counts: ['show', 'shows'], about: 'A Going answer to a show that is over.', dated: 'changed' },
  { id: 'artists_seen', label: 'Artists Seen', category: 'shows', counts: ['show', 'shows'], about: 'A show with the sets the member chose as seen.', dated: 'changed' },
  { id: 'reviews', label: 'Review after a show', category: 'shows', counts: ['review', 'reviews'], about: 'A review the member confirmed. Dismissed ones do not count.', dated: 'changed' },
  { id: 'guests', label: 'Guests', category: 'shows', counts: ['show', 'shows'], about: 'A show the member brings guests to.', dated: 'changed' },
  { id: 'tickets', label: 'Ticket details', category: 'shows', counts: ['show', 'shows'], about: 'A show with the member’s own ticket details.', dated: 'created' },
  { id: 'set_of_the_night', label: 'Set of the Night', category: 'shows', feature: 'set_of_the_night', counts: ['pick', 'picks'], about: 'A favorite set of a past show.', dated: 'created' },
  { id: 'arrivals', label: 'Concert Day: “I’m Here”', category: 'shows', feature: 'concert_day', counts: ['arrival', 'arrivals'], about: 'The member said that they are at the show.', dated: 'created', limit: 'Whoever only looks at Concert Day leaves no record.' },
  { id: 'checklist', label: 'Concert Day: checklist', category: 'shows', feature: 'concert_day', counts: ['entry', 'entries'], about: 'An entry the member added to a show’s checklist.', dated: 'created', limit: 'Whoever only looks at Concert Day leaves no record.' },
  { id: 'planned_sets', label: 'Festival Mode: planned sets', category: 'shows', feature: 'festival_mode', counts: ['set', 'sets'], about: 'A set the member plans to see at a festival.', dated: 'created' },
  { id: 'calendar_links', label: 'Calendar subscription', category: 'shows', feature: 'calendar_feed', counts: ['link', 'links'], about: 'A private calendar address the member created.', dated: 'created', limit: 'Whether a calendar still asks for it is not counted.' },
  { id: 'shows_added', label: 'Shows added', category: 'shows', counts: ['show', 'shows'], about: 'A show the member added.', dated: 'created', limit: 'Known only since late December 2026. Shows added before, or by an import without a member, are not in it.' },

  { id: 'spending', label: 'Spending', category: 'personal', feature: 'spending', hides: 'spending', counts: ['entry', 'entries'], about: 'A cost entered for a show or a festival. Amounts are never read.', dated: 'created' },
  { id: 'merch', label: 'Merch', category: 'personal', feature: 'merch', hides: 'merch', counts: ['item', 'items'], about: 'An item in the member’s collection.', dated: 'created' },
  { id: 'goals', label: 'Goals', category: 'personal', feature: 'goals', hides: 'goals', counts: ['goal', 'goals'], about: 'A goal the member keeps now.', dated: 'created' },
  { id: 'bucket_list', label: 'Bucket list', category: 'personal', feature: 'bucket_list', hides: 'bucket_list', counts: ['artist', 'artists'], about: 'An artist the member still wants to see.', dated: 'created', limit: 'Artists who were seen or removed are no longer in it.' },
  { id: 'passport_stamps', label: 'Passport', category: 'personal', feature: 'passport', counts: ['stamp', 'stamps'], about: 'A stamp is recorded when the member watches it being pressed, so it tells who opened Passport.', dated: 'none' },
  { id: 'badges_earned', label: 'Badges earned', category: 'personal', feature: 'badges', counts: ['badge', 'badges'], about: 'Badges follow from attendance. They say nothing about whether the member looks at them.', dated: 'created', follows: true },

  { id: 'journal_cards', label: 'Concert Journal', category: 'creative', feature: 'journal', hides: 'journal', counts: ['card', 'cards'], about: 'A card with photos or notes for a show.', dated: 'created' },
  { id: 'ticket_stubs', label: 'Ticket Stubs', category: 'creative', feature: 'ticket_stubs', hides: 'studio', counts: ['stub', 'stubs'], about: 'A stub the member made in Studio.', dated: 'created' },
  { id: 'dream_festivals', label: 'Dream Festivals', category: 'creative', feature: 'dream_festivals', hides: 'studio', counts: ['festival', 'festivals'], about: 'A festival the member designed in Studio.', dated: 'created' },
  { id: 'top_picks', label: 'Top Picks', category: 'creative', feature: 'top_picks', counts: ['pick', 'picks'], about: 'A favorite on the member’s profile.', dated: 'none' },
  { id: 'help_me_choose', label: 'Help me choose', category: 'creative', feature: 'help_me_choose', counts: ['saved round', 'saved rounds'], about: 'The round kept now, one for each category.', dated: 'none', limit: 'Earlier rounds are not kept.' },
  { id: 'recap_posters', label: 'Recap: chosen posters', category: 'creative', feature: 'recap', counts: ['choice', 'choices'], about: 'Posters the member chose for a Recap.', dated: 'none', limit: 'Whoever only looks at a Recap leaves no record.' },

  { id: 'follows', label: 'Followed artists', category: 'app', counts: ['artist', 'artists'], about: 'An artist the member follows for new music.', dated: 'created' },
  { id: 'notification_choices', label: 'Notification choices', category: 'app', counts: ['choice', 'choices'], about: 'A notification setting the member changed.', dated: 'changed', limit: 'A member who keeps every default has none.' },
  { id: 'push_devices', label: 'Push notifications', category: 'app', counts: ['device', 'devices'], about: 'A device that receives push notifications.', dated: 'created', limit: 'A device that stops answering is removed.' },
  { id: 'explore_guides', label: 'Explore', category: 'app', feature: 'explore', counts: ['guide', 'guides'], about: 'A guide the member finished.', dated: 'created' },
  { id: 'corrections', label: 'Corrections', category: 'app', feature: 'corrections', counts: ['correction', 'corrections'], about: 'A correction the member suggested.', dated: 'created' },
] as const satisfies readonly Recorded[]

export const UNRECORDED = [
  { id: 'weather', label: 'Weather', category: 'shows', feature: 'weather', why: NOTHING_KEPT },
  { id: 'venue_guides', label: 'Venue guides', category: 'shows', feature: 'venue_guides', why: NOTHING_KEPT },
  { id: 'replay', label: 'Replay finished', category: 'creative', feature: 'recap', why: ON_DEVICE },
  { id: 'recap_card', label: 'Recap images made', category: 'creative', feature: 'recap', why: ON_DEVICE },
  { id: 'profile_card', label: 'Profile card', category: 'creative', feature: 'profile_card', why: ON_DEVICE },
  { id: 'shared_pictures', label: 'Pictures shared', category: 'creative', why: ON_DEVICE },
  { id: 'search', label: 'Search', category: 'app', why: NOTHING_KEPT },
  { id: 'offline', label: 'Offline copy', category: 'app', why: 'It is refreshed without the member, so a request would not mean that they use it.' },
  { id: 'music_opened', label: 'Songs and releases opened', category: 'app', why: ON_DEVICE },
] as const satisfies readonly Unrecorded[]

export type FigureId = (typeof RECORDED)[number]['id']
