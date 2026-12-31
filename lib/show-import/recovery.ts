// An unfinished import review survives a reload, a closed tab or a phone that dropped the page (V2.2.5, in place of the server drafts of FT-0245).
// It stays in this browser: one review, for a week, gone with sign-out, "Start over" and the finished import. Poster files are not in it; they come
// back when the package is chosen again. What is read back is only a start: the package is compared with Show Tracker anew, and the server checks
// everything once more before it saves.
import type { ImportManifest } from '@/lib/show-import/contract'
import type { EnrichmentChoice } from '@/lib/show-import/enrichment'
import type { Resolution, ResolveResult, ShowDraft } from '@/lib/show-import/review'
import type { ReviewState } from '@/lib/show-import/review-state'

export const REVIEW_KEY = 'st:import-review:v1'
export const REVIEW_DAYS = 7

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
interface Stored {
  v: 1
  at: number
  name: string
  manifest: ImportManifest
  shows: ShowDraft[]
  decisions: Array<[string, Resolution]>
  picked: Pick<ResolveResult, 'venues' | 'artists' | 'groups'>
  asked: string[]
  matches: Array<[string, EnrichmentChoice | null]>
  details: Array<[string, boolean]>
  /** Absent in a review saved by an earlier release: then the question is asked. */
  zones?: Array<[string, string]>
}
export interface SavedReview { name: string; at: number; state: ReviewState }

const pickedOf = <T extends { reason: string }>(lists: Record<string, T[]>) =>
  Object.fromEntries(Object.entries(lists).flatMap(([ref, list]) => { const own = list.filter(({ reason }) => reason === 'picked'); return own.length ? [[ref, own]] : [] }))

export function saveReview(store: Store | null, name: string, state: ReviewState, now = Date.now()): void {
  const { manifest, resolved } = state
  const stored: Stored = {
    v: 1, at: now, name, manifest,
    // An image chosen here is gone after a reload; the show falls back to the one its package names.
    shows: state.shows.map((show) => (show.poster?.startsWith('file:') ? { ...show, poster: manifest.shows.find(({ import_id }) => import_id === show.import_id)?.poster ?? null } : show)),
    decisions: [...state.entities].flatMap(([key, { resolution }]) => (resolution ? [[key, resolution] as [string, Resolution]] : [])),
    picked: { venues: pickedOf(resolved.venues), groups: pickedOf(resolved.groups),
      artists: Object.fromEntries(Object.entries(pickedOf(Object.fromEntries(Object.entries(resolved.artists).map(([ref, entry]) => [ref, entry.candidates])))).map(([ref, candidates]) => [ref, { candidates, spotify: null }])) },
    asked: [...state.asked], matches: [...state.matches], details: [...state.details], zones: [...state.zones],
  }
  // A full or blocked storage only means that this review cannot be continued later.
  try { store?.setItem(REVIEW_KEY, JSON.stringify(stored)) } catch { dropSavedReview(store) }
}

export function dropSavedReview(store: Pick<Storage, 'removeItem'> | null): void {
  try { store?.removeItem(REVIEW_KEY) } catch { /* nothing to drop */ }
}

export function readSavedReview(store: Store | null, now = Date.now()): SavedReview | null {
  try {
    const stored = JSON.parse(store?.getItem(REVIEW_KEY) ?? 'null') as Stored | null
    if (!stored) return null
    if (stored.v !== 1 || !(stored.at <= now + 60_000) || now - stored.at > REVIEW_DAYS * 86_400_000 || !stored.manifest?.shows?.length || !Array.isArray(stored.shows)) throw new Error('unusable')
    const entities: ReviewState['entities'] = new Map(stored.decisions.map(([key, resolution]) => {
      const at = key.indexOf(':')
      return [key, { kind: key.slice(0, at) as 'venue', ref: key.slice(at + 1), resolution, suggestion: null, note: null }]
    }))
    return { name: String(stored.name), at: stored.at, state: {
      manifest: stored.manifest, resolved: { ...stored.picked, shows: [] }, entities, asked: new Set(stored.asked), shows: stored.shows, matches: new Map(stored.matches), details: new Map(stored.details), zones: new Map(stored.zones ?? []),
    } }
  } catch {
    dropSavedReview(store)
    return null
  }
}

/** The same shows in the same order: then the files of a package that is opened again belong to the saved review. */
export const samePackage = (a: ImportManifest, b: ImportManifest) => a.shows.length === b.shows.length && a.shows.every(({ import_id, title }, index) => b.shows[index].import_id === import_id && b.shows[index].title === title)
