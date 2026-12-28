// What the Import, Export and History views ask the server (V2.2.5).
import type { LinkCheck, RequestChange } from '@/lib/data-transfer/compare'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import type { TransferKind, TransferRecords } from '@/lib/data-transfer/kinds'
import { spotifyArtistUrl } from '@/lib/entities'
import { readResponse } from '@/lib/read-response'
import { packageFileName } from '@/lib/show-import/package-words'
import type { SpotifyCheck } from '@/lib/show-import/review'

const BASE = '/api/data-transfer/admin'
const post = async <T>(path: string, body: unknown, fallback: string) => readResponse<T>(await fetch(`${BASE}/${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body),
}), fallback)

/** Shows as a package for the AI Importer, ready to save as a file. */
export async function loadPackage(shows: readonly string[], day: string): Promise<{ name: string; text: string }> {
  const manifest = await readResponse<{ shows: Array<{ title: string }> }>(await fetch('/api/show-import/admin/package', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ shows }),
  }), 'The package could not be written. Try again.')
  return { name: packageFileName(manifest.shows.map(({ title }) => title), day), text: JSON.stringify(manifest, null, 2) }
}

export const loadRecords = async (kind: TransferKind, signal?: AbortSignal) =>
  readResponse<TransferRecords>(await fetch(`${BASE}/records?kind=${kind}`, { cache: 'no-store', signal }), 'The records could not be read. Try again.')

/** The records that earlier addresses lead to now. */
export async function resolveSlugs(kind: TransferKind, slugs: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  if (kind === 'releases') return found
  for (let at = 0; at < slugs.length; at += 100) {
    const answer = await post<{ found: Record<string, string> }>('slugs', { kind, slugs: slugs.slice(at, at + 100) }, 'The file could not be compared. Try again.')
    for (const [slug, id] of Object.entries(answer.found)) found.set(slug, id)
  }
  return found
}

/** Asks about at most 20 Spotify links. A failed request counts as unchecked, so that an outage never blocks the rest of a file. */
export async function checkLinks(links: readonly string[]): Promise<Map<string, LinkCheck>> {
  const answer = await post<{ checks: Record<string, SpotifyCheck> }>('links', { ids: links.map((link) => link.slice(-22)) }, 'Not checked').catch(() => null)
  return new Map(links.map((link): [string, LinkCheck] => {
    const check = answer?.checks[link.slice(-22)]
    return [spotifyArtistUrl(link.slice(-22)), check?.state === 'verified' ? { state: 'found', name: check.name, image: check.image_url } : { state: check?.state === 'missing' ? 'missing' : 'unchecked' }]
  }))
}

export interface ImportOutcome { operation: string; changed: number; created: number }
export interface Transfer {
  id: string; at: string; direction: 'import' | 'export' | 'package'; kind: TransferKind; file_name: string | null; rows: number
  counts: Record<string, unknown> | null; by: string | null
}
export interface TransferPage { transfers: Transfer[]; more: boolean }

export async function loadHistory(after?: Transfer, signal?: AbortSignal): Promise<TransferPage> {
  const query = after ? `?${new URLSearchParams({ before_at: after.at, before_id: after.id })}` : ''
  return readResponse<TransferPage>(await fetch(`${BASE}/history${query}`, { cache: 'no-store', signal }), 'The history could not be read.')
}

export type SaveOutcome = { state: 'saved'; result: ImportOutcome } | { state: 'refused'; error: string } | { state: 'unknown' }
  /** Nothing is saved yet: this is what it changes for members. `again` says why it is shown a second time. */
  | { state: 'effect'; effect: ImportEffect; again?: string }

/** Saves an import. One that changes what members' statistics count is answered with its effect first; `print` says that this effect was seen. When the connection breaks, the history tells whether it was saved; if that fails too, the answer is unknown. */
export async function saveImport(request: { operation: string; kind: TransferKind; format: 'csv' | 'json'; file_name: string; rows: number; changes: RequestChange[]; print?: string }): Promise<SaveOutcome> {
  try {
    const response = await fetch(`${BASE}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(request) })
    const answer = await response.json().catch(() => null) as { result?: ImportOutcome; effect?: ImportEffect; error?: string } | null
    if (answer?.effect) return { state: 'effect', effect: answer.effect, ...(answer.error ? { again: answer.error } : {}) }
    if (response.ok && answer?.result) return { state: 'saved', result: answer.result }
    return { state: 'refused', error: answer?.error || 'The import could not be completed.' }
  } catch (error) {
    if (!(error instanceof TypeError)) return { state: 'refused', error: (error as Error).message }
    return findImport(request.operation)
  }
}

export async function findImport(operation: string): Promise<SaveOutcome> {
  try {
    const done = (await loadHistory()).transfers.find((transfer) => transfer.id === operation)
    return done ? { state: 'saved', result: { operation, changed: Number(done.counts?.changed ?? 0), created: Number(done.counts?.created ?? 0) } }
      : { state: 'refused', error: 'The connection failed and nothing was saved. Try again.' }
  } catch {
    return { state: 'unknown' }
  }
}

/** Notes an export in the history. The file is already there, so a failure is not worth an error. */
export const noteExport = (kind: TransferKind, format: 'csv' | 'json', file_name: string, rows: number) =>
  post('exports', { operation: crypto.randomUUID(), kind, format, file_name, rows }, 'The export could not be noted.').then(() => true, () => false)
