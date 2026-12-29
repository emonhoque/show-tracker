/*
 * The profile card (FT-0213): a picture a member saves or shares of their concert life. This file says what the card may hold and how a member's
 * choices become what is drawn. Pure and client-safe; the reads are in source.server.ts and the drawing in render.ts, on the artwork engine every
 * other picture uses.
 *
 * What a card can never hold, because the source never carries it: email, any amount of money, tickets, Journal photographs or text, the name of a
 * secret badge (locked or found: the picture leaves the app), and anything of another member. What only the member sees in the app (the Passport,
 * goals, the bucket list) starts off. The rest is on their community profile, or, for the artists they saw most, on the Recap picture they can
 * already share. Nothing is uploaded or stored: the picture is drawn on the member's device.
 */
import { featureVisible, type FeatureChoices } from '@/lib/features'
import { looksLikeEmail } from '../recap/input'
import { number, plural } from '../recap/kit'

export const CARD_BLOCKS = [
  { id: 'identity', label: 'Name and photo', private: false },
  { id: 'figures', label: 'Shows, artists and venues', private: false },
  { id: 'shows', label: 'Favorite shows', private: false },
  { id: 'artists', label: 'Artists seen most', private: false },
  { id: 'badges', label: 'Badges', private: false },
  { id: 'passport', label: 'Passport', private: true },
  { id: 'goals', label: 'Goals in progress', private: true },
  { id: 'bucketList', label: 'Bucket list', private: true },
] as const
export type CardBlock = (typeof CARD_BLOCKS)[number]['id']
export type CardChoices = Record<CardBlock, boolean>

export const defaultChoices = (): CardChoices => Object.fromEntries(CARD_BLOCKS.map((block) => [block.id, !block.private])) as CardChoices

/** The card's formats: two of the engine's own (lib/artwork/formats.ts). */
export const CARD_FORMATS = ['portrait', 'square'] as const
export type CardFormat = (typeof CARD_FORMATS)[number]

export interface CardShow { id: string; title: string; poster_url: string | null }

/** Everything a card may be drawn from, all of it the member's own. A part that could not be read is empty. */
export interface ProfileCardSource {
  member: { displayName: string; username: string | null; avatarUrl: string | null }
  figures: { shows: number; artists: number; venues: number; sets: number; since: number | null } | null
  /** The concerts of the member's Hall of Fame (FT-0389), or their latest shows while they chose none. */
  shows: { favorites: boolean; list: CardShow[] }
  artists: Array<{ name: string; times: number }>
  /** The names of ordinary earned badges, and how many badges there are in all. */
  badges: { names: string[]; total: number } | null
  passport: { venues: number; cities: number; countries: number; places: string[] } | null
  goals: Array<{ label: string; current: number; target: number }>
  bucketList: string[]
}

/** What one drawing holds: the source cut down to the member's choices. A block with nothing in it is left out, never drawn empty. */
export interface ProfileCardInput extends Omit<ProfileCardSource, 'member' | 'shows'> {
  name: string | null
  handle: string | null
  avatarUrl: string | null
  initials: string
  shows: ProfileCardSource['shows'] | null
}

/** Up to two letters for a photo that is missing or cannot be loaded. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = (words.length > 1 ? [words[0], words.at(-1)!] : words).map((word) => Array.from(word)[0] ?? '')
  return letters.join('').toLocaleUpperCase('en-US') || '♪'
}

/** The source without the features the member hides (lib/features.ts): those are not offered. */
export const withoutHidden = (source: ProfileCardSource, features: FeatureChoices): ProfileCardSource => ({
  ...source,
  goals: featureVisible(features, 'goals') ? source.goals : [],
  bucketList: featureVisible(features, 'bucket_list') ? source.bucketList : [],
})

/** The blocks this member has something for: a choice for an empty block is not offered. */
export function availableBlocks(source: ProfileCardSource): CardBlock[] {
  const has: Record<CardBlock, boolean> = {
    identity: true,
    figures: (source.figures?.shows ?? 0) > 0,
    shows: source.shows.list.length > 0,
    artists: source.artists.length > 0,
    badges: (source.badges?.names.length ?? 0) > 0,
    passport: (source.passport?.venues ?? 0) > 0,
    goals: source.goals.length > 0,
    bucketList: source.bucketList.length > 0,
  }
  return CARD_BLOCKS.map(({ id }) => id).filter((id) => has[id])
}

export function cardInput(source: ProfileCardSource, choices: CardChoices): ProfileCardInput {
  const on = new Set(availableBlocks(source).filter((block) => choices[block]))
  // As on the Recap picture: a display name that is an email address is not printed.
  const name = looksLikeEmail(source.member.displayName) ? '' : source.member.displayName.trim()
  return {
    name: on.has('identity') && name ? name : null,
    handle: on.has('identity') && source.member.username ? `@${source.member.username}` : null,
    avatarUrl: on.has('identity') ? source.member.avatarUrl : null,
    initials: initialsOf(name),
    figures: on.has('figures') ? source.figures : null,
    shows: on.has('shows') ? source.shows : null,
    artists: on.has('artists') ? source.artists : [],
    badges: on.has('badges') ? source.badges : null,
    passport: on.has('passport') ? source.passport : null,
    goals: on.has('goals') ? source.goals : [],
    bucketList: on.has('bucketList') ? source.bucketList : [],
  }
}

const count = (n: number, one: string, many?: string) => `${number(n)} ${plural(n, one, many)}`

/** "4 countries · 19 cities · 37 venues", the largest first, leaving out what is only one place. */
export function passportLine(passport: NonNullable<ProfileCardSource['passport']>): string {
  return [
    passport.countries > 1 ? count(passport.countries, 'country', 'countries') : '',
    passport.cities > 1 ? count(passport.cities, 'city', 'cities') : '',
    count(passport.venues, 'venue'),
  ].filter(Boolean).join(' · ')
}

export const cardFileName = (style: string, format: CardFormat) => `profile-card-${style}-${format}.png`
