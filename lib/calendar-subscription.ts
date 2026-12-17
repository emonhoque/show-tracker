// Shared, client-safe parts of the personal calendar subscription (FT-0053, B-85).

/** The feed route. It reads its credential from the Authorization header alone, never from the URL (see lib/calendar-credential.ts). */
export const calendarFeedPath = '/api/calendar/feed'
/** Where a member manages the credential (status, issue or replace, revoke). */
export const calendarSettingsPath = '/api/calendar/subscription'

/** The calendar's display name in every application that shows one. */
export const calendarFeedName = 'Show Tracker: Going'

/**
 * Links that open a subscription in a calendar application, built from the subscription URL the member was given.
 * Each carries the credential, so they are shown only to the member who just issued it, open in a new tab with no referrer
 * and are never stored. Google and Microsoft fetch the feed from their own servers, so they necessarily receive the URL.
 */
export function calendarAppLinks(feedUrl: string) {
  const webcal = feedUrl.replace(/^https?:/i, 'webcal:')
  return {
    apple: webcal,
    google: 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(webcal),
    outlook: 'https://outlook.live.com/calendar/0/addfromweb?url=' + encodeURIComponent(feedUrl) + '&name=' + encodeURIComponent(calendarFeedName),
  }
}
