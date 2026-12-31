// MAINT-17, browser side: open a package (bounded ZIP or JSON), prepare posters for upload (scaled down in the browser
// only when a poster exceeds the request limit or the stored size), and run an approved import through the
// administrator routes. Nothing here is a security boundary; the server re-checks everything.
import { canvasFile } from '@/lib/artwork/canvas'
import { readImageInfo } from '@/lib/image-file'
import { ImageUploadError, shrinkImage, type ShrinkLimits } from '@/lib/image-upload-client'
import { EXAMPLE_MANIFEST, IMPORT_LIMITS, MANIFEST_FILENAME, POSTER_FOLDER, importJsonSchema, parseManifest, type ContractIssue, type ImportManifest } from '@/lib/show-import/contract'
import { KIT_FILES, aiImportInstructions } from '@/lib/show-import/instructions'
import { needsDownscale, posterProblem, sha256Hex } from '@/lib/show-import/images'
import type { ImportBatch } from '@/lib/show-import/review'
import { PackageError, createStoredZip, extractEntry, readZipDirectory } from '@/lib/show-import/zip'

export interface LoadedPoster {
  key: string
  name: string
  bytes: Uint8Array
  type: string
  width: number
  height: number
  problem: string | null
  /** An object URL for previews; revoked when the package is closed. */
  url: string | null
}

export interface OpenedPackage {
  name: string
  kind: 'zip' | 'json'
  manifest: ImportManifest
  posters: Map<string, LoadedPoster>
  ignored: string[]
}

export type OpenResult = { ok: true; pkg: OpenedPackage } | { ok: false; issues: ContractIssue[] }

const fail = (message: string): OpenResult => ({ ok: false, issues: [{ path: '', message }] })
const PASTE_THE_BLOCK = 'This is not valid JSON on its own. Copy only the complete JSON block of the answer, from its first { to its last }, without the text before or after it.'
const manifestTooLarge = () => fail('The manifest is larger than 1 MB.')

export function loadPoster(key: string, name: string, bytes: Uint8Array): LoadedPoster {
  const info = readImageInfo(bytes)
  const problem = bytes.length > IMPORT_LIMITS.posterBytes ? `${name} is larger than 15 MB.` : posterProblem(bytes, name)
  return {
    key, name, bytes, type: info?.type ?? 'application/octet-stream', width: info?.width ?? 0, height: info?.height ?? 0, problem,
    url: problem || typeof URL.createObjectURL !== 'function' ? null : URL.createObjectURL(new Blob([bytes as BlobPart], { type: info!.type })),
  }
}

export function closePackage(pkg: OpenedPackage | null, extra: Iterable<LoadedPoster> = []) {
  for (const poster of [...(pkg?.posters.values() ?? []), ...extra]) if (poster.url) URL.revokeObjectURL(poster.url)
}

function openJsonManifest(name: string, text: string): OpenResult {
  const parsed = parseManifest(text)
  if (!parsed.ok) return parsed
  return { ok: true, pkg: { name, kind: 'json', manifest: parsed.manifest, posters: new Map(), ignored: [] } }
}

/**
 * Accepts raw JSON or one enclosing Markdown block, with the same byte limit as a JSON file. An assistant's whole answer, with words around that block, is refused: what belongs to
 * the package is never guessed. The message then says what to copy.
 */
export function openPastedPackage(text: string): OpenResult {
  if (text.length > IMPORT_LIMITS.manifestBytes || new TextEncoder().encode(text).length > IMPORT_LIMITS.manifestBytes) {
    return manifestTooLarge()
  }
  const trimmed = text.trim()
  const fenced = /^(`{3,}|~{3,})(?:json)?[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?[ \t]*\1$/i.exec(trimmed)
  const manifest = fenced ? (fenced[2] ?? '').trim() : trimmed
  if (!manifest) return fail('Paste the contents of a shows.json manifest, then select Review JSON.')
  const opened = openJsonManifest('Pasted JSON', manifest)
  const alone = manifest.startsWith('{') && manifest.endsWith('}') && !/^(`{3,}|~{3,})/m.test(manifest)
  if (!opened.ok && manifest.includes('{') && !alone) return fail(PASTE_THE_BLOCK)
  return opened
}

/** Opens a ZIP or JSON package chosen by the administrator. Every limit is checked before the content is used. */
export async function openPackage(file: File): Promise<OpenResult> {
  if (file.size > IMPORT_LIMITS.packageBytes) return fail('The file is larger than 60 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
  if (!isZip) {
    if (!/\.json$/i.test(file.name) && bytes[0] !== 0x7b && bytes[0] !== 0xef) return fail('Choose a .zip package or a .json manifest.')
    if (bytes.length > IMPORT_LIMITS.manifestBytes) return manifestTooLarge()
    const text = decode(bytes)
    if (text === null) return fail('The manifest is not UTF-8 text.')
    return openJsonManifest(file.name, text)
  }
  try {
    const directory = readZipDirectory(bytes)
    const text = decode(await extractEntry(bytes, directory.manifest))
    if (text === null) return fail('shows.json is not UTF-8 text.')
    const parsed = parseManifest(text)
    if (!parsed.ok) return parsed
    const posters = new Map<string, LoadedPoster>()
    for (const entry of directory.posters) posters.set(entry.path, loadPoster(entry.path, entry.path, await extractEntry(bytes, entry)))
    // Poster paths are matched exactly, and a reference that differs only in letter case is ambiguous.
    for (const show of parsed.manifest.shows) {
      if (show.poster && !posters.has(show.poster) && [...posters.keys()].some((path) => path.toLowerCase() === show.poster!.toLowerCase())) {
        return fail(`${show.import_id} refers to ${show.poster}, but the package holds that file with different letter case. Use the exact file name.`)
      }
    }
    return { ok: true, pkg: { name: file.name, kind: 'zip', manifest: parsed.manifest, posters, ignored: directory.ignored } }
  } catch (error) {
    if (error instanceof PackageError) return fail(error.message)
    return fail('The package could not be read.')
  }
}

function decode(bytes: Uint8Array): string | null {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}

// ---- Posters for upload ----------------------------------------------------------------------------------------------

export interface PosterUpload { key: string; bytes: Uint8Array; type: string; sha256: string; resized: boolean }

const POSTER_LIMITS: ShrinkLimits = {
  maxBytes: IMPORT_LIMITS.uploadBytes,
  steps: [[IMPORT_LIMITS.storedEdge, 0.9], [3200, 0.85], [2560, 0.82], [2048, 0.8]],
  transparency: 'white',
}

/** The bytes to upload for one poster: the original, or a JPEG scaled to fit the request limit and the stored size. */
export async function preparePosterUpload(poster: LoadedPoster): Promise<PosterUpload> {
  if (!needsDownscale(poster.bytes.length, poster)) {
    return { key: poster.key, bytes: poster.bytes, type: poster.type, sha256: await sha256Hex(poster.bytes), resized: false }
  }
  try {
    const { bytes, type } = await shrinkImage(poster.bytes, POSTER_LIMITS)
    return { key: poster.key, bytes, type, sha256: await sha256Hex(bytes), resized: true }
  } catch (error) {
    const unreadable = error instanceof ImageUploadError && error.code !== 'cannot-reduce'
    throw new Error(unreadable ? `${poster.name} could not be read by this browser.` : `${poster.name} could not be made small enough to upload.`)
  }
}

// ---- Running an import -------------------------------------------------------------------------------------------------

export interface ImportResult {
  status: 'completed'
  operation: string
  replayed?: boolean
  shows: Array<{ import_id: string; id: string; slug: string | null; title: string; date_time: string; poster: boolean; updated?: boolean }>
  counts: { shows: number; venues: number; artists: number; groups: number; posters: number; updated?: number; details?: number; presales?: number }
}

export type ImportOutcome =
  | { outcome: 'completed'; result: ImportResult; previous: boolean }
  | { outcome: 'failed'; error: string }
  | { outcome: 'unknown'; error: string }

export type ImportProgress = { stage: 'preparing' | 'starting' | 'uploading' | 'creating'; done: number; total: number; label: string }

async function json(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({}))
}

/** Uploads the posters the batch needs (skipping those already stored) and runs it. Safe to call again with the same id. */
export async function runImport(
  operationId: string,
  batch: ImportBatch,
  uploads: readonly PosterUpload[],
  onProgress: (progress: ImportProgress) => void,
): Promise<ImportOutcome> {
  const base = `/api/show-import/admin/operations`
  try {
    onProgress({ stage: 'starting', done: 0, total: 1, label: 'Starting the import' })
    const begin = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation_id: operationId, batch }) })
    const started = await json(begin)
    if (!begin.ok) return { outcome: 'failed', error: String(started.error ?? 'The import could not start.') }
    if (started.status === 'completed') return { outcome: 'completed', result: started.result as ImportResult, previous: true }

    const stored = new Set(started.uploaded as string[])
    const pending = uploads.filter((upload) => !stored.has(upload.sha256))
    for (const [index, upload] of pending.entries()) {
      onProgress({ stage: 'uploading', done: index, total: pending.length, label: `Uploading poster ${index + 1} of ${pending.length}` })
      const response = await fetch(`${base}/${operationId}/posters?sha256=${upload.sha256}`, {
        method: 'POST', headers: { 'Content-Type': upload.type }, body: upload.bytes as BodyInit,
      })
      if (!response.ok) {
        const body = await json(response)
        return { outcome: 'failed', error: `${upload.key.startsWith('file:') ? 'A poster' : upload.key}: ${String(body.error ?? 'could not be uploaded.')} Nothing was imported.` }
      }
    }

    onProgress({ stage: 'creating', done: pending.length, total: pending.length, label: 'Saving approved changes' })
    const run = await fetch(`${base}/${operationId}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch }) })
    const body = await json(run)
    if (run.ok && body.outcome === 'completed') {
      const result = body.result as ImportResult
      return { outcome: 'completed', result, previous: Boolean(result.replayed) || result.operation !== operationId }
    }
    if (body.outcome === 'unknown' || run.status === 503 || run.status === 504) {
      return { outcome: 'unknown', error: String(body.error ?? 'The import did not answer.') }
    }
    return { outcome: 'failed', error: String(body.error ?? 'The import could not be completed.') }
  } catch {
    // A network failure can happen after the server committed: the outcome is unknown until the status is read.
    return { outcome: 'unknown', error: 'The connection was lost during the import.' }
  }
}

/** The operation's state after an unknown outcome. */
export async function readImportStatus(operationId: string): Promise<{ status: 'pending' | 'completed'; result: ImportResult | null } | null> {
  try {
    const response = await fetch(`/api/show-import/admin/operations/${operationId}`, { cache: 'no-store' })
    if (!response.ok) return null
    const body = await json(response)
    return { status: body.status as 'pending' | 'completed', result: (body.result as ImportResult) ?? null }
  } catch {
    return null
  }
}

// ---- The AI preparation kit --------------------------------------------------------------------------------------------


async function examplePoster(title: string, subtitle: string, hue: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 840
  const context = canvas.getContext('2d')!
  context.fillStyle = `hsl(${hue} 45% 22%)`
  context.fillRect(0, 0, 600, 840)
  context.fillStyle = '#fff'
  context.textAlign = 'center'
  context.font = 'bold 44px sans-serif'
  context.fillText(title, 300, 380)
  context.font = '28px sans-serif'
  context.fillText(subtitle, 300, 440)
  context.font = '18px sans-serif'
  context.fillText('Example poster (synthetic)', 300, 800)
  const blob = await canvasFile(canvas)
  return new Uint8Array(await blob!.arrayBuffer())
}

/** What the administrator writes to the assistant beside the kit and the sources. */
export const KIT_INSTRUCTION = 'Read the attached preparation kit and create a Show Tracker import package from the supplied sources.'

/**
 * The one file an AI assistant needs: instructions, schema, today's venues and an example with two generated posters (one shared by both
 * festival days). Made anew at every download, from the contract the importer checks with. Without the venues there is no kit: it throws.
 */
export async function preparationKit(): Promise<Uint8Array> {
  const response = await fetch('/api/show-import/admin/venues', { cache: 'no-store' })
  const venues: unknown = response.ok ? await response.json() : null
  if (!Array.isArray(venues)) throw new Error('The venues could not be read, so the kit was not made. Try again.')
  return kitZip(venues, {
    'show-001.png': await examplePoster('The Example Headliners', 'Spring Tour · Harbor Hall', 220),
    'lakeside-fest.png': await examplePoster(EXAMPLE_MANIFEST.groups?.[1]?.name ?? 'Lakeside Fest', 'Example festival', 150),
  })
}

export function kitZip(venues: readonly unknown[], posters: Record<string, Uint8Array>): Uint8Array {
  const encoder = new TextEncoder()
  const written = (value: unknown) => encoder.encode(JSON.stringify(value, null, 2) + '\n')
  return createStoredZip([
    { path: KIT_FILES.prompt, bytes: encoder.encode(aiImportInstructions()) },
    { path: KIT_FILES.schema, bytes: written(importJsonSchema()) },
    { path: KIT_FILES.venues, bytes: written(venues) },
    { path: `${KIT_FILES.example}/${MANIFEST_FILENAME}`, bytes: written(EXAMPLE_MANIFEST) },
    ...Object.entries(posters).map(([name, bytes]) => ({ path: `${KIT_FILES.example}/${POSTER_FOLDER}/${name}`, bytes })),
  ])
}
