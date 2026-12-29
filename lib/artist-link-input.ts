// Pasted Spotify and Apple Music artist references: the one place that turns what a person typed or pasted (a profile
// link, a Spotify URI or a bare identifier) into an artist identifier. Pure and client-safe, so the dialogs can say at once
// what was understood and the routes repeat exactly the same check on the server. Nothing here requests anything: a pasted
// link is only ever read for its identifier, and the identifier is then checked through the existing fixed provider
// clients (Spotify's artist endpoint, Apple's lookup endpoint). Short links (spotify.link, apple.co) cannot be read
// without opening them, so they are refused with a message that says how to get the full link.

import { parseAppleMusicProfileUrl, APPLE_MUSIC_ID } from '@/lib/apple-music'

export const SPOTIFY_ARTIST_ID = /^[A-Za-z0-9]{22}$/

export type SpotifyInputResult = { ok: true; id: string } | { ok: false; error: string }
export type AppleInputResult = { ok: true; id: string; storefront: string } | { ok: false; error: string }

const MAX_INPUT = 500
const SPOTIFY_HELP = 'Paste the artist’s Spotify link (https://open.spotify.com/artist/…), its Spotify URI (spotify:artist:…) or its 22-character artist ID.'
const OTHER_SPOTIFY_KINDS: Record<string, string> = {
  album: 'an album', track: 'a song', playlist: 'a playlist', user: 'a user profile', show: 'a podcast', episode: 'a podcast episode',
  audiobook: 'an audiobook', genre: 'a genre page', concert: 'a concert page', prerelease: 'a pre-release page',
}
// Spotify's country-prefixed links: /intl-de/artist/…, /intl-pt-br/artist/….
const INTL_SEGMENT = /^intl-[a-z]{2}(-[a-z]{2,4})?$/i

const text = (input: unknown): string | null => (typeof input === 'string' ? input.trim() : null)

/** Reads the Spotify artist ID from a profile link, a `spotify:artist:` URI or a bare ID. Never requests anything. */
export function parseSpotifyArtistInput(input: unknown): SpotifyInputResult {
  const value = text(input)
  if (value === null || !value) return { ok: false, error: 'Paste a Spotify artist link or ID.' }
  if (value.length > MAX_INPUT) return { ok: false, error: 'That is too long to be a Spotify artist link or ID.' }
  if (SPOTIFY_ARTIST_ID.test(value)) return { ok: true, id: value }

  const uri = /^spotify:([a-z]+):([A-Za-z0-9]+)$/i.exec(value)
  if (uri) {
    if (uri[1].toLowerCase() !== 'artist') {
      const what = OTHER_SPOTIFY_KINDS[uri[1].toLowerCase()]
      return { ok: false, error: `That is ${what ? `${what}` : 'something other than an artist'}, not an artist profile. ${SPOTIFY_HELP}` }
    }
    return SPOTIFY_ARTIST_ID.test(uri[2]) ? { ok: true, id: uri[2] } : { ok: false, error: 'That Spotify URI does not hold a valid artist ID. ' + SPOTIFY_HELP }
  }

  let url: URL
  try { url = new URL(value) } catch { return { ok: false, error: 'That is not a Spotify artist link or ID. ' + SPOTIFY_HELP } }
  if (url.protocol !== 'https:') return { ok: false, error: 'Only https://open.spotify.com links are supported. ' + SPOTIFY_HELP }
  if (url.username || url.password || url.port) return { ok: false, error: 'That link is not a plain Spotify link. ' + SPOTIFY_HELP }
  if (url.hostname === 'music.apple.com') return { ok: false, error: 'That is an Apple Music link. Use the Apple Music profile instead, or paste a Spotify link here.' }
  if (url.hostname === 'spotify.link' || url.hostname === 'spoti.fi') {
    return { ok: false, error: 'That is a shortened Spotify link, which Show Tracker does not open. Open it in Spotify and copy the artist’s full link. ' + SPOTIFY_HELP }
  }
  if (url.hostname !== 'open.spotify.com') return { ok: false, error: 'That is not a Spotify link. It must start with https://open.spotify.com/. ' + SPOTIFY_HELP }

  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length > 0 && INTL_SEGMENT.test(segments[0])) segments.shift()
  const kind = (segments[0] ?? '').toLowerCase()
  if (kind !== 'artist') {
    const what = OTHER_SPOTIFY_KINDS[kind]
    return { ok: false, error: what ? `That is a link to ${what}, not an artist profile. ${SPOTIFY_HELP}` : `That is not an artist profile link. ${SPOTIFY_HELP}` }
  }
  if (segments.length !== 2) return { ok: false, error: 'That artist link is not in the usual form. ' + SPOTIFY_HELP }
  return SPOTIFY_ARTIST_ID.test(segments[1]) ? { ok: true, id: segments[1] } : { ok: false, error: 'That link does not end with a valid Spotify artist ID. ' + SPOTIFY_HELP }
}

/**
 * Reads the Apple Music artist identifier from a profile link (any storefront, with or without the slug) or a bare
 * identifier (looked up in the US storefront, as a search result is). Never requests anything.
 */
export function parseAppleMusicArtistInput(input: unknown): AppleInputResult {
  const value = text(input)
  if (value === null || !value) return { ok: false, error: 'Paste an Apple Music artist link or ID.' }
  if (APPLE_MUSIC_ID.test(value)) return { ok: true, id: value, storefront: 'us' }
  if (/^spotify:/i.test(value) || /^https:\/\/open\.spotify\.com\//i.test(value)) {
    return { ok: false, error: 'That is a Spotify link. Use the Spotify profile instead, or paste an Apple Music link here.' }
  }
  return parseAppleMusicProfileUrl(value)
}

export type SpotifyKind = 'artist' | 'track' | 'album'
export type SpotifyLinkResult = { ok: true; kind: SpotifyKind; id: string } | { ok: false; error: string }
const LINK_HELP = 'In Spotify, choose Share, then Copy link.'

/** Whether what was typed is meant as a link, so that a search field can read it as one. */
export const looksLikeLink = (input: string) => /^\s*(https?:\/\/|spotify:|(open|play)\.spotify\.com\/|spotify\.link\/|spoti\.fi\/|music\.apple\.com\/)/i.test(input)

/** What a Spotify link or URI names: an artist, a song or an album, with its identifier. Never requests anything (Top Picks, FT-0389). */
export function parseSpotifyLink(input: unknown): SpotifyLinkResult {
  const value = text(input)
  if (!value) return { ok: false, error: 'Paste a Spotify link.' }
  if (value.length > MAX_INPUT) return { ok: false, error: 'That is too long to be a Spotify link.' }
  const named = (kind: string, id: string | undefined): SpotifyLinkResult => {
    if (kind !== 'artist' && kind !== 'track' && kind !== 'album') {
      const what = OTHER_SPOTIFY_KINDS[kind]
      return { ok: false, error: `${what ? `That is a link to ${what}` : 'That link names nothing that can be chosen here'}. Only artists, songs and albums can be chosen.` }
    }
    return id && SPOTIFY_ARTIST_ID.test(id) ? { ok: true, kind, id } : { ok: false, error: `That link is not complete. ${LINK_HELP}` }
  }
  const uri = /^spotify:([a-z]+):([^:]*)$/i.exec(value)
  if (uri) return named(uri[1].toLowerCase(), uri[2])

  let url: URL
  try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`) } catch { return { ok: false, error: `That is not a Spotify link. ${LINK_HELP}` } }
  if (url.hostname === 'spotify.link' || url.hostname === 'spoti.fi') {
    return { ok: false, error: 'That is a shortened link, which Show Tracker does not open. Open it, then copy the full link from Spotify.' }
  }
  if (url.hostname === 'music.apple.com') return { ok: false, error: 'That is an Apple Music link. Only Spotify links work here.' }
  if (url.hostname !== 'open.spotify.com' || url.protocol !== 'https:' || url.username || url.password || url.port) return { ok: false, error: `That is not a Spotify link. ${LINK_HELP}` }
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length > 0 && INTL_SEGMENT.test(segments[0])) segments.shift()
  return named((segments[0] ?? '').toLowerCase(), segments.length === 2 ? segments[1] : undefined)
}
