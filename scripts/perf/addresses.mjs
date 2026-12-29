// The addresses every measurement opens, from the bench facts (bench.json). One list, so that a page is the same page in every tool.

/** Every address a member's pages read. */
export function reads({ show, past, festivalDay, festival, group, venue, artist, big }) {
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 7)
  const year = new Date().getFullYear()
  return [
  '/api/profile', '/api/profile/preferences', '/api/profile/overview', '/api/profile/expense-visibility', '/api/shows/upcoming', '/api/shows/past',
  '/api/shows/past?search=night', `/api/shows/month?month=${day}`, `/api/shows/${show.id}`, `/api/shows/${past.id}`, `/api/shows/${show.id}/costs`, `/api/shows/${show.id}/presales`,
  `/api/shows/${festivalDay.id}/companion`, '/api/companion', `/api/series/${group.id}`, `/api/series/${festival.id}`, `/api/series/${festival.id}/festival`, `/api/series/${group.id}/costs`,
  `/api/artists/${artist.id}`, `/api/artists/${artist.id}/spotify`, `/api/venues/${venue.id}`, `/api/venues/${venue.id}?view=page`, '/api/releases', '/api/notifications', '/api/badges', '/api/goals', '/api/bucket-list', '/api/merch', '/api/merch/stats',
  '/api/my-shows', '/api/my-shows?year=all', '/api/costs/shows', '/api/costs/shows?year=all&include=summary', '/api/costs/summary', '/api/costs/summary?year=all', `/api/recap?year=${year}`, '/api/recap?year=all', '/api/offline/snapshot', '/api/calendar/subscription', '/api/search?q=synthetic', `/api/rsvps/${show.id}`,
  // Only after `stack.mjs scale`.
  ...(big ? [`/api/shows/${big.festivalDay.id}`, `/api/shows/${big.festivalDay.id}/companion`, `/api/series/${big.festival.id}/festival`, `/api/artists/identities?q=scale`] : []),
]
}

/** The pages a member opens, by the name the reports use. */
export function pages(bench) {
  const { show, past, festival, group, venue, artist, big } = bench
  return {
    home: '/', shows: '/shows', show: `/shows/${show.slug}`, 'past show': `/shows/${past.slug}`, artist: `/artists/${artist.slug}`, venue: `/venues/${venue.slug}`,
    group: `/series/${group.slug}`, festival: `/series/${festival.slug}/festival`, music: '/music', profile: '/profile', 'my shows': '/shows/history', badges: '/profile/badges',
    recap: '/profile/recap', goals: '/profile/goals', merch: '/profile/merch', passport: '/profile/passport', notifications: '/notifications', concert: '/companion',
    member: bench.memberPage ?? '/member/benchlarge', settings: '/profile/settings',
    ...(big ? { 'big festival': `/series/${big.festival.slug}/festival`, 'big festival day': `/shows/${big.festivalDay.slug}` } : {}),
  }
}

/** A name that stays the same from one seed to the next: ids and slugs carry the day of the run. */
export function nameOf(address, { past, festival, big }) {
  const plain = address.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id').replace(/month=[\d-]+/, 'month=next').replace(/year=\d{4}/, 'year=this')
  if (address.includes(past.id)) return '/api/shows/:past'
  if (big && (address.includes(big.festival.id) || address.includes(big.festivalDay.id))) return plain.replace(':id', ':big')
  return address.includes(festival.id) ? plain.replace(':id', ':festival') : plain
}
