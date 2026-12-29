import { problemOf, StudioError, type Creation, type KeepRequest, type KeepResult, type KeptFestival, type KeptStub, type Studio, type StudioApi, type StudioProblem } from './client'
import type { StubDocument } from './stub'

// What the member has made, while the pages are open. A change is shown at once and sent a moment later by itself; there is no Save to forget. Until the
// server has confirmed it, the change stays here and is sent again. Nothing is written to the device, so nothing of a member is left on it.

/** `waiting`: not sent yet or to be sent again. `changed`: another window or device wrote it meanwhile, and the member decides. `refused`: sending again would not help. */
export type Saving = { state: 'saved' | 'waiting' | 'saving' | 'changed' } | { state: 'refused'; why: StudioProblem }
export interface Shelf { studio: Studio; saving: ReadonlyMap<string, Saving> }

const PAUSE_MS = 900
/** An older answer is shown and asked for again behind it: something may have been made on another device. */
const FRESH_MS = 5 * 60_000
const AGAIN_MS = 15_000
export const SAVED: Saving = { state: 'saved' }
/** Problems that pass. Anything else is the member's to solve. */
const PASSES = new Set<StudioProblem>(['offline', 'failed'])

interface Work { timer?: ReturnType<typeof setTimeout>; sending: boolean; dirty: boolean; /** What has to be done before it is sent. */ after?: Promise<void>; /** The attempt whose answer has not arrived. */ attempt?: { saveId: string; document: Creation['document'] }; lastSave?: string; /** Settles when the answer to it is here, whatever it says. */ answer?: Promise<void>; /** The last revision the server confirmed. */ known?: number }

export class StudioStore {
  private now: Shelf | null = null
  private readonly listeners = new Set<() => void>()
  private readonly work = new Map<string, Work>()
  private asking: Promise<void> | null = null
  /** When the server was last asked; 0 when that answer may be out of date. */
  private at = 0
  /** Goes up with every change here: an answer asked for before it says nothing about the creations now. */
  private turn = 0
  private readonly api: StudioApi
  private readonly newId: () => string

  constructor(api: StudioApi, newId: () => string = () => crypto.randomUUID()) { this.api = api; this.newId = newId }

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly read = () => this.now
  private tell(next: Shelf) { this.now = next; for (const listener of this.listeners) listener() }

  /** Reads everything, or again where that was some time ago; `again` asks in any case. What is here stays on the page meanwhile. */
  load(again = false): Promise<void> {
    if (this.now && !again && Date.now() - this.at < FRESH_MS) return Promise.resolve()
    const { turn } = this
    this.asking ??= this.api.studio().then((studio) => this.take(studio, turn)).finally(() => { this.asking = null })
    return this.asking
  }
  /** The answer that came with the page. It counts once. */
  stock(studio: Studio) {
    if (this.stocked === studio) return
    this.stocked = studio
    this.take(studio, this.turn)
  }
  private stocked: Studio | null = null
  /** Changes that are not confirmed yet are kept over the answer, and what was just deleted does not come back with it. */
  private take(answer: Studio, turn: number) {
    if (this.left) return
    const here = this.now?.studio, late = here && turn !== this.turn, open = here ? [...here.stubs, ...here.festivals].filter(({ id }) => this.unsent(id)) : []
    const studio = late ? { ...answer, stubs: here.stubs, festivals: here.festivals } : [...this.leaving.keys(), ...this.untorn.keys()].reduce(without, open.reduce(withCreation, answer))
    this.at = late ? 0 : Date.now()
    this.tell({ studio, saving: this.now?.saving ?? new Map() })
  }
  /** Something elsewhere was changed: the next page asks again. */
  outdate() { this.at = 0 }
  /** The member is gone from this tab, and with them everything of theirs. */
  leave() {
    this.left = true
    for (const { timer } of this.work.values()) clearTimeout(timer)
    this.work.clear()
    this.leaving.clear()
    this.untorn.clear()
    this.wholes.clear()
    this.now = null
  }
  private left = false

  readonly search: StudioApi['artists'] = (query, signal) => this.api.artists(query, signal)
  find(id: string): Creation | undefined { return this.now?.studio.stubs.find((one) => one.id === id) ?? this.now?.studio.festivals.find((one) => one.id === id) }
  private unsent(id: string) { const work = this.work.get(id); return Boolean(work && (work.dirty || work.sending)) }
  /** Whether closing the page would lose something. The demo keeps nothing anyway. */
  unsaved(): boolean { return [...this.work.keys()].some((id) => { const saving = this.savingOf(id); return this.unsent(id) && !(saving.state === 'refused' && saving.why === 'demo') }) }

  private mark(id: string, saving: Saving) {
    if (!this.now) return
    const next = new Map(this.now.saving)
    if (saving.state === 'saved') next.delete(id); else next.set(id, saving)
    this.tell({ ...this.now, saving: next })
  }
  savingOf(id: string): Saving { return this.now?.saving.get(id) ?? SAVED }

  /** A new creation, or the next state of one. */
  put(creation: Creation, soon = false) {
    if (!this.now) return
    this.turn++
    this.tell({ ...this.now, studio: withCreation(this.now.studio, creation) })
    const work = this.work.get(creation.id) ?? { sending: false, dirty: false }
    this.work.set(creation.id, work)
    work.dirty = true
    // A show has one stub: the old one has to be gone before its ticket can be torn again.
    if (creation.kind === 'stub' && !creation.revision) for (const { was, run } of this.leaving.values()) if (was.kind === 'stub' && was.showId === creation.showId) work.after = run()
    const { state } = this.savingOf(creation.id)
    if (state === 'changed') return
    if (state !== 'saving') this.mark(creation.id, { state: 'waiting' })
    this.sendIn(creation.id, soon ? 0 : PAUSE_MS)
  }

  private sendIn(id: string, ms: number) {
    const work = this.work.get(id)
    if (!work) return
    clearTimeout(work.timer)
    if (ms === 0) void this.send(id); else work.timer = setTimeout(() => void this.send(id), ms)
  }
  /** Sends at once what is waiting: the page is being left, or the connection is back. */
  flush() { for (const [id, work] of this.work) if (work.dirty && !work.sending && this.savingOf(id).state === 'waiting') this.sendIn(id, 0) }

  private async send(id: string): Promise<void> {
    const work = this.work.get(id)
    if (!work || !this.find(id) || work.sending || !work.dirty) return
    clearTimeout(work.timer)
    work.sending = true
    await work.after
    if (this.work.get(id) !== work) return
    work.dirty = false
    const creation = this.find(id)!
    // The same document sent again keeps its number, so a save whose answer got lost is not carried out twice.
    const attempt = work.attempt?.document === creation.document ? work.attempt : { saveId: this.newId(), document: creation.document }
    const before = work.attempt
    work.attempt = attempt
    this.mark(id, { state: 'saving' })
    try {
      const asked = this.api.keep(requestOf(creation, attempt.saveId))
      work.answer = asked.then((answer) => { work.known = answer.revision; work.attempt = undefined }, (error) => { if (!PASSES.has(problemOf(error)) && problemOf(error) !== 'revision') work.attempt = undefined })
      const { revision, stub } = await asked
      if (this.work.get(id) !== work) return
      work.lastSave = attempt.saveId
      this.settle(id, revision, stub)
    } catch (error) {
      const why = problemOf(error), detail = error instanceof StudioError ? error.detail : {}
      work.sending = false
      if (this.work.get(id) !== work) return
      work.dirty = true
      // The save before this one was carried out and only its answer was lost: what is stored is this member's own last state.
      if (why === 'revision' && detail.revision && detail.lastSave && [before?.saveId, work.lastSave].includes(detail.lastSave)) { this.rebase(id, detail.revision); return void this.send(id) }
      if (why === 'revision') return this.mark(id, { state: 'changed' })
      if (!PASSES.has(why)) return this.mark(id, { state: 'refused', why })
      this.mark(id, { state: 'waiting' })
      this.sendIn(id, AGAIN_MS)
    }
  }

  private rebase(id: string, revision: number, stub?: KeepResult['stub']) {
    const creation = this.find(id)
    this.turn++
    if (creation && this.now) this.tell({ ...this.now, studio: withCreation(this.now.studio, { ...creation, revision, ...(creation.kind === 'stub' && stub) } as Creation) })
  }
  private settle(id: string, revision: number, stub?: KeepResult['stub']) {
    const work = this.work.get(id)
    if (!work) return
    work.sending = false
    this.rebase(id, revision, stub)
    if (work.dirty) { this.mark(id, { state: 'waiting' }); this.sendIn(id, PAUSE_MS) } else this.mark(id, SAVED)
  }

  /** After another window wrote it: this version goes over the other one, or the other one is taken. */
  async decide(id: string, mine: boolean) {
    const work = this.work.get(id), creation = this.find(id)
    if (!work || !creation || !this.now) return
    const answer = await this.api.studio(), other = [...answer.stubs, ...answer.festivals].find((one) => one.id === id)
    work.attempt = undefined
    if (!mine) { this.work.delete(id); this.tell({ ...this.now, studio: other ? withCreation(this.now.studio, other) : without(this.now.studio, id) }); return this.mark(id, SAVED) }
    this.rebase(id, other?.revision ?? 0)
    this.mark(id, { state: 'waiting' })
    this.sendIn(id, 0)
  }

  /** Takes a creation away. It is asked for only after `ms`, so that Undo, the answer, needs no server. */
  remove(id: string, ms: number, failed: (why: StudioProblem) => void): () => void {
    const creation = this.find(id)
    if (!creation || !this.now) return () => {}
    this.turn++
    this.tell({ ...this.now, studio: without(this.now.studio, id) })
    const work = this.work.get(id)
    clearTimeout(work?.timer)
    this.work.delete(id)
    this.mark(id, SAVED)
    const back = () => {
      const again = { ...creation, revision: Math.max(creation.revision, work?.known ?? 0) }
      // What the server had not confirmed is sent again, under the number it had.
      if (work && (work.dirty || work.attempt)) { this.work.set(id, { ...work, sending: false }); this.put(again) } else if (this.now) this.tell({ ...this.now, studio: withCreation(this.now.studio, again) })
    }
    let open = true, going: Promise<void> | undefined
    // Whoever asks while it is already on its way waits for the same answer.
    const run = () => { if (open) { open = false; going = carryOut() } return going ?? Promise.resolve() }
    const carryOut = async () => {
      clearTimeout(timer)
      try { await this.erase(creation, work) } catch (error) { if (problemOf(error) !== 'not_found' && !this.left) { back(); failed(problemOf(error)) } }
      this.leaving.delete(id)
      this.turn++
    }
    const timer = setTimeout(() => void run(), ms)
    this.leaving.set(id, { was: creation, run })
    return () => { if (!open) return; open = false; clearTimeout(timer); this.leaving.delete(id); this.turn++; back() }
  }
  /** Deletes it on the server, also where its last save is still on the way, or was carried out and only the answer got lost. */
  private async erase({ id, revision }: Creation, work?: Work) {
    await work?.answer
    const at = Math.max(revision, work?.known ?? 0), lost = work?.attempt
    if (!at && !lost) return
    try { await this.api.remove(id, at || 1) } catch (error) {
      const now = lost && error instanceof StudioError && error.code === 'revision' && error.detail.lastSave === lost.saveId ? error.detail.revision : undefined
      if (!now) throw error
      await this.api.remove(id, now)
    }
  }

  /** Takes a tear back: the stub is gone, and the ticket of its show is whole again, with its design, its colors and what was written on it. */
  untear(id: string, failed: (why: StudioProblem) => void) {
    const stub = this.find(id)
    if (stub?.kind !== 'stub' || !stub.showId) return
    const { format, design, color, note } = stub.document
    this.wholes.set(stub.showId, { format, design, color, note })
    this.untorn.set(id, stub.showId)
    this.remove(id, 0, (why) => { this.untorn.delete(id); failed(why) })
  }
  /** Which show's ticket a stub went back to. */
  untornShow(id: string): string | undefined { return this.untorn.get(id) }
  /** How a ticket looked before its tear was undone. */
  wholeAs(showId: string): StubDocument | undefined { return this.wholes.get(showId) }
  private readonly untorn = new Map<string, string>()
  private readonly wholes = new Map<string, StubDocument>()

  /** Deleted here, and not yet on the server. */
  private readonly leaving = new Map<string, { was: Creation; run: () => Promise<void> }>()
  /** The page is closed: deletions that still wait for Undo are carried out, and changes are sent. */
  end() { for (const { run } of [...this.leaving.values()]) void run(); this.flush() }
}

const requestOf = (creation: Creation, saveId: string): KeepRequest => {
  const { id, revision: baseRevision } = creation
  return creation.kind === 'stub' ? { saveId, id, baseRevision, kind: 'stub', showId: creation.showId, document: creation.document } : { saveId, id, baseRevision, kind: 'festival', document: creation.document }
}
const newestDay = (a: KeptStub, b: KeptStub) => b.facts.day.localeCompare(a.facts.day) || b.facts.no - a.facts.no
const newestMade = (a: KeptFestival, b: KeptFestival) => b.createdAt.localeCompare(a.createdAt)
const swap = <T extends { id: string }>(list: readonly T[], one: T, order: (a: T, b: T) => number): T[] => [...list.filter(({ id }) => id !== one.id), one].sort(order)
const withCreation = (studio: Studio, one: Creation): Studio => (one.kind === 'stub' ? { ...studio, stubs: swap(studio.stubs, one, newestDay) } : { ...studio, festivals: swap(studio.festivals, one, newestMade) })
const without = (studio: Studio, gone: string): Studio => ({ ...studio, stubs: studio.stubs.filter(({ id }) => id !== gone), festivals: studio.festivals.filter(({ id }) => id !== gone) })
