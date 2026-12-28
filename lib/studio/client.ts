import type { FestivalDocument, Found } from './festival'
import type { StubFacts, TornStub } from './stub'

// What Studio asks of a server, in one object, as the Journal does (lib/journal/client.ts). A ticket stub and a dream festival are kept as the member's
// choices alone; both are private to the member, and no picture of them is stored. The Journal keeps its own routes, tables and photos.

/** A show the member went to, with what a stub prints about it. */
export interface StubShow { showId: string; facts: StubFacts; posterUrl: string | null }

interface Kept { id: string; revision: number; createdAt: string }
/** The show as it was when the ticket was torn: a stub stays as it is when its show is changed or deleted, and only its note is ever written again. */
export interface KeptStub extends Kept { kind: 'stub'; showId: string | null; facts: StubFacts; posterUrl: string | null; document: TornStub }
export interface KeptFestival extends Kept { kind: 'festival'; document: FestivalDocument }
export type Creation = KeptStub | KeptFestival

export interface Studio {
  /** Every show the member went to, newest first. */
  shows: StubShow[]
  stubs: KeptStub[]
  festivals: KeptFestival[]
  /** Names from the member's bucket list, for a lineup. */
  wanted: Found[]
}

export type KeepRequest = { saveId: string; id: string; baseRevision: number } & ({ kind: 'stub'; showId: string | null; document: TornStub } | { kind: 'festival'; document: FestivalDocument })
/** `stub`: what the server printed on a stub that was just torn. */
export interface KeepResult { revision: number; stub?: Pick<KeptStub, 'facts' | 'posterUrl'> }

export type StudioProblem = 'offline' | 'signed_out' | 'off' | 'demo' | 'not_found' | 'invalid' | 'revision' | 'not_attended' | 'exists' | 'full' | 'failed'
export class StudioError extends Error {
  readonly code: StudioProblem
  /** For `revision`: what is stored now, and the number of the save that wrote it. */
  readonly detail: { revision?: number; lastSave?: string }
  constructor(code: StudioProblem, detail: StudioError['detail'] = {}) {
    super(code)
    this.name = 'StudioError'
    this.code = code
    this.detail = detail
  }
}
export const problemOf = (error: unknown): StudioProblem => (error instanceof StudioError ? error.code : 'failed')

export interface StudioApi {
  studio: () => Promise<Studio>
  /** Writes the whole document. Sent again with the same number it is answered again and not carried out twice. */
  keep: (request: KeepRequest) => Promise<KeepResult>
  remove: (id: string, revision: number) => Promise<void>
  /** Artists by name: those Show Tracker knows first, then those of the music service. Looking adds nobody to Show Tracker. */
  artists: (query: string, signal: AbortSignal) => Promise<Found[]>
}
