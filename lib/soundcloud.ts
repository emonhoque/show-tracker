// FT-0124 (DEC-572): manual SoundCloud artist profile links. Pure and client-safe: the one rule for what a profile link is,
// shared by the route, the dialog and the member surfaces. Nothing here (or anywhere) requests SoundCloud: a pasted link is
// only parsed, then stored as https://soundcloud.com/<permalink>. There is no API, no search and no catalogue discovery.

/** The stored form, which the database also enforces: one lower-case permalink of 3 to 25 characters. */
export const SOUNDCLOUD_URL = /^https:\/\/soundcloud\.com\/[a-z0-9_-]{3,25}$/

export const isSoundCloudProfileUrl = (value: unknown): value is string => typeof value === 'string' && SOUNDCLOUD_URL.test(value)

// First path segments that are SoundCloud's own pages, not people (they would otherwise pass the permalink shape).
const RESERVED = new Set([
  'discover', 'you', 'upload', 'stream', 'search', 'charts', 'pages', 'settings', 'messages', 'notifications', 'tags', 'popular',
  'jobs', 'mobile', 'feed', 'people', 'stations', 'logout', 'login', 'imprint', 'terms-of-use', 'creators', 'community-guidelines',
  'download', 'legal', 'copyright', 'press', 'apps', 'blog', 'premium', 'go', 'now', 'library', 'likes', 'tracks', 'sets',
])

const HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'])
const WRONG_PAGE = 'Paste the link to the artist’s profile page. It looks like https://soundcloud.com/artist-name.'

export type SoundCloudLinkResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * Reads a pasted SoundCloud profile link and returns its stored form. Accepts soundcloud.com, www.soundcloud.com and
 * m.soundcloud.com over https (or a bare soundcloud.com/name), ignores a query, a fragment and a trailing slash, and rejects
 * track, playlist and other pages with a message an administrator can act on.
 */
export function parseSoundCloudProfileUrl(input: string): SoundCloudLinkResult {
  let text = (input ?? '').trim()
  if (!text) return { ok: false, error: 'Paste a SoundCloud artist link.' }
  if (text.length > 300) return { ok: false, error: 'That link is too long to be a SoundCloud artist link.' }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`
  let url: URL
  try { url = new URL(text) } catch { return { ok: false, error: 'That is not a web address. ' + WRONG_PAGE } }
  if (url.protocol !== 'https:') return { ok: false, error: 'Only https://soundcloud.com links are supported.' }
  if (url.username || url.password || url.port) return { ok: false, error: 'That link is not a plain SoundCloud link. ' + WRONG_PAGE }
  if (!HOSTS.has(url.hostname)) return { ok: false, error: 'That is not a SoundCloud link. It must start with https://soundcloud.com/.' }

  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length === 0) return { ok: false, error: WRONG_PAGE }
  if (segments.length > 1) return { ok: false, error: 'That looks like a track, playlist or sub-page. ' + WRONG_PAGE }
  const permalink = segments[0].toLowerCase()
  if (RESERVED.has(permalink)) return { ok: false, error: 'That is a SoundCloud page, not an artist profile. ' + WRONG_PAGE }
  if (!/^[a-z0-9_-]{3,25}$/.test(permalink)) return { ok: false, error: 'That is not a SoundCloud artist name. Names have 3 to 25 letters, numbers, hyphens or underscores.' }
  return { ok: true, url: `https://soundcloud.com/${permalink}` }
}
