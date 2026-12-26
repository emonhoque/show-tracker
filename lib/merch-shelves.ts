import type { MerchItem } from '@/lib/types'

/*
 * How the collection is arranged (FT-0386): one group for each artist, the largest first. The artists with several items get a shelf of
 * their own, everyone else shares one section, and the same order is the order of the artist selector above them.
 */

export interface MerchArtist {
  /** Stable for the whole collection, so a chosen artist stays chosen while a search narrows the items. */
  key: string
  name: string
  /** The linked artist, whose page can be opened; null for a name that was only typed. */
  artistId: string | null
  image: string | null
}

export interface MerchArtistGroup extends MerchArtist {
  items: MerchItem[]
}

const sameName = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')

/**
 * The artist of every item, by item id. Items linked to the same artist belong together whatever name was typed. An item without a link
 * joins the linked artist of the same name, unless two linked artists share that name: then nothing says which one is meant.
 */
export function merchArtists(items: readonly MerchItem[]): Map<string, MerchArtist> {
  const linked = new Map<string, MerchArtist>()
  const byName = new Map<string, Set<string>>()
  for (const item of items) {
    if (!item.artist_id) continue
    const name = item.artist?.artist_name ?? item.artist_name
    if (!linked.has(item.artist_id)) linked.set(item.artist_id, { key: item.artist_id, name, artistId: item.artist_id, image: item.artist?.image_url ?? null })
    for (const known of [name, item.artist_name]) byName.set(sameName(known), (byName.get(sameName(known)) ?? new Set()).add(item.artist_id))
  }
  const typed = new Map<string, MerchArtist>()
  return new Map(items.map((item) => {
    const name = sameName(item.artist_name)
    const named = byName.get(name)
    const id = item.artist_id ?? (named?.size === 1 ? [...named][0] : null)
    if (id) return [item.id, linked.get(id)!]
    if (!typed.has(name)) typed.set(name, { key: `name:${name}`, name: item.artist_name.trim(), artistId: null, image: null })
    return [item.id, typed.get(name)!]
  }))
}

/** The items by artist, each group in the order the items came in. Largest group first, then by name; or by name alone. */
export function groupMerchByArtist(items: readonly MerchItem[], artists: ReadonlyMap<string, MerchArtist>, order: 'size' | 'name' = 'size'): MerchArtistGroup[] {
  const groups = new Map<string, MerchArtistGroup>()
  for (const item of items) {
    const artist = artists.get(item.id)
    if (!artist) continue
    const group = groups.get(artist.key)
    if (group) group.items.push(item)
    else groups.set(artist.key, { ...artist, items: [item] })
  }
  return [...groups.values()].sort((a, b) =>
    (order === 'size' ? b.items.length - a.items.length : 0) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key))
}

/** Shelves for the artists with several items; the single items share one section. */
export function merchShelves(groups: readonly MerchArtistGroup[]) {
  return { shelves: groups.filter((group) => group.items.length > 1), singles: groups.filter((group) => group.items.length === 1) }
}
