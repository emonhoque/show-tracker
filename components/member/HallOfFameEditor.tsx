'use client'

// Choosing a Hall of Fame (FT-0389), mobile first: one category at a time, the member's picks on top in their own order, and their whole
// history below, newest first, narrowed by a search. A pick moves up or down, is removed, or makes room for another; nothing is ever
// ordered or chosen automatically. A choice that is hidden from others now stays in its place with the reason until the member removes it.
// "Help me choose" (Showdown, FT-0394, DEC-929) compares two at a time in the same dialog. The server checks every pick again when it is saved.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Swords, X } from 'lucide-react'
import { FestivalRow, SetRow } from '@/components/member/HallOfFame'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Showdown } from '@/components/showdown/Showdown'
import { useShowdown } from '@/components/showdown/use-showdown'
import { Button, IconButton } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import {
  editionDates, HALL_CATEGORIES, HALL_CATEGORY_LABELS, HALL_OF_FAME_LIMIT, hallSetName, HIDDEN_NOTES, matchesHallSearch, moveEntry, picksOf, shownOf,
  type HallCategory, type HallDraft, type HallEntry, type HallHidden, type HallOfFame,
} from '@/lib/hall-of-fame'
import { failureText } from '@/lib/failure-text'
import { formatUserTime } from '@/lib/time'

/** Candidates drawn at once; the search finds anything older. */
const PAGE = 30
/** Help me choose is offered from this many experiences: with fewer, a round of ten asks the same pairs again. */
const SHOWDOWN_FROM = 6

interface EditorData { stored: Record<string, unknown>; draft: HallDraft; candidates: HallOfFame }

async function readEditor(signal?: AbortSignal): Promise<EditorData> {
  const response = await fetch('/api/profile/hall-of-fame', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Your history could not be loaded.')
  return await response.json() as EditorData
}

export function HallOfFameEditor({ onClose, onSaved }: { onClose: () => void; onSaved: (hall: HallOfFame) => void }) {
  const [data, setData] = useState<EditorData | null>(null)
  const [draft, setDraft] = useState<HallDraft | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [category, setCategory] = useState<HallCategory>('concerts')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [comparing, setComparing] = useState(false)
  const showdown = useShowdown()
  const helpButton = useRef<HTMLButtonElement>(null)

  /** Shows what was read. With `edited`, what the member had chosen stays, as far as it can still be chosen. */
  const show = useCallback((body: EditorData, edited?: HallDraft) => {
    const still = (key: HallCategory) => new Set<string>([...body.candidates[key], ...body.draft[key]].map((entry) => entry.key))
    setData(body)
    setDraft(edited ? Object.fromEntries(HALL_CATEGORIES.map((key) => [key, edited[key].filter((entry) => still(key).has(entry.key))])) as HallDraft : body.draft)
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    readEditor(abort.signal).then((body) => show(body), () => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [attempt, show])

  const picks = useMemo(() => (draft ? draft[category] : []), [draft, category])
  const chosen = useMemo(() => new Set(picks.map((entry) => entry.key)), [picks])
  const matches = useMemo(() => (data ? data.candidates[category].filter((entry) => !chosen.has(entry.key) && matchesHallSearch(entry, query)) : []),
    [data, category, chosen, query])
  const full = picks.length >= HALL_OF_FAME_LIMIT
  const changed = Boolean(data && draft) && JSON.stringify(picksOf(draft!)) !== JSON.stringify(picksOf(data!.draft))

  const change = (next: HallDraft[HallCategory]) => { setError(''); setDraft((current) => (current ? { ...current, [category]: next } : current)) }
  const add = (entry: HallEntry) => { if (!full) change([...picks, entry]) }

  const back = () => {
    setComparing(false)
    requestAnimationFrame(() => helpButton.current?.focus({ preventScroll: true }))
  }
  const requestClose = () => {
    if (saving) return
    if (comparing) back()
    else if (changed) setDiscardOpen(true)
    else onClose()
  }
  const compare = () => {
    if (!showdown.states) void showdown.load()
    setComparing(true)
  }

  const save = async () => {
    if (!draft || !data) return
    setError('')
    setSaving(true)
    try {
      const response = await fetch('/api/profile/hall-of-fame', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choices: picksOf(draft), stored: data.stored }) })
      const body = await response.json().catch(() => ({})) as { error?: string; reason?: string }
      // Something changed meanwhile: the member looks again at how it is now. Only their list changed elsewhere replaces what they chose here.
      if (response.status === 409) show(await readEditor(), body.reason === 'history' ? draft : undefined)
      if (!response.ok) throw new Error(body.error || 'Your Hall of Fame could not be saved.')
      onSaved(shownOf(draft))
    } catch (caught) {
      setError(failureText(caught, 'Your Hall of Fame could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  const candidates = data?.candidates[category] ?? []
  const { title } = HALL_CATEGORY_LABELS[category]
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
        <DialogContent size="picker" busy={saving} className="fame-editor">
          <DialogHeader>
            <DialogTitle>{comparing ? 'Help me choose' : 'Hall of Fame'}</DialogTitle>
            <DialogDescription>{comparing ? `${title} from shows you went to, two at a time.` : 'Up to three of each, from shows you went to. You choose the order, and other members see it on your profile.'}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {failed ? (
              <ErrorState title="Could not load your history" onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
            ) : !data || !draft ? (
              <div className="member-dialog-wait"><Spinner label="Loading" /></div>
            ) : comparing ? (
              showdown.states ? (
                <Showdown category={category} entries={candidates} state={showdown.states[category]} onState={(next) => showdown.change(category, next)} failed={showdown.problem === 'save'}
                  chosen={chosen} full={full} onAdd={add} />
              ) : showdown.problem === 'load' ? <ErrorState title="Could not load your earlier answers" onRetry={() => void showdown.load()} />
                : <div className="member-dialog-wait"><Spinner label="Loading" /></div>
            ) : (
              <div className="fame-editor-body">
                <SegmentedControl label="Category" value={category} onValueChange={(next) => { setCategory(next); setQuery(''); setShown(PAGE) }}
                  options={HALL_CATEGORIES.map((key) => ({ value: key, label: `${HALL_CATEGORY_LABELS[key].title} ${draft[key].length}/${HALL_OF_FAME_LIMIT}` }))} />
                <section aria-label={`Your favorite ${title.toLowerCase()}`}>
                  {picks.length === 0 ? (
                    <p className="member-quiet fame-editor-none">{HALL_CATEGORY_LABELS[category].empty}. Your profile leaves this part out.</p>
                  ) : (
                    <ol className="fame-editor-picks">
                      {picks.map((entry, index) => (
                        <li key={entry.key}>
                          <span className="fame-row-rank" aria-hidden="true">{index + 1}</span>
                          <EntryText entry={entry} />
                          <span className="fame-editor-actions">
                            <IconButton label={`Move ${label(entry)} up`} disabled={index === 0} onClick={() => change(moveEntry(picks, index, index - 1))}><ArrowUp aria-hidden="true" /></IconButton>
                            <IconButton label={`Move ${label(entry)} down`} disabled={index === picks.length - 1} onClick={() => change(moveEntry(picks, index, index + 1))}><ArrowDown aria-hidden="true" /></IconButton>
                            <IconButton label={`Remove ${label(entry)}`} onClick={() => change(picks.filter((_, at) => at !== index))}><X aria-hidden="true" /></IconButton>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
                <section aria-label={`Choose from your ${title.toLowerCase()}`} className="fame-editor-choose">
                  {candidates.length >= SHOWDOWN_FROM && (
                    <Button ref={helpButton} type="button" variant="outline" onClick={compare}><Swords aria-hidden="true" />Help me choose</Button>
                  )}
                  <SearchField label={category === 'sets' ? 'Search artists, labels or shows' : category === 'festivals' ? 'Search festivals' : 'Search shows, venues or places'}
                    value={query} onValueChange={(value) => { setQuery(value); setShown(PAGE) }} />
                  {full && <p className="member-quiet" role="status">You have three. Remove one to add another.</p>}
                  {candidates.length === 0 ? (
                    <p className="member-quiet">{category === 'festivals' ? 'No festival days in your history yet.' : category === 'sets' ? 'No sets in your history yet.' : 'No past shows in your history yet.'}</p>
                  ) : matches.length === 0 ? (
                    <p className="member-quiet">{query ? 'Nothing matches that search.' : 'Everything here is already chosen.'}</p>
                  ) : (
                    <ul className="fame-editor-list">
                      {matches.slice(0, shown).map((entry) => (
                        <li key={entry.key}>
                          <EntryText entry={entry} />
                          <IconButton label={`Add ${label(entry)}`} variant="outline" disabled={full} onClick={() => add(entry)}><Plus aria-hidden="true" /></IconButton>
                        </li>
                      ))}
                    </ul>
                  )}
                  {matches.length > shown && <Button type="button" variant="outline" className="w-full" onClick={() => setShown((value) => value + PAGE)}>Show more</Button>}
                </section>
              </div>
            )}
          </DialogBody>
          <DialogFooter error={error || undefined}>
            {comparing ? <Button type="button" variant="outline" onClick={back}><ArrowLeft aria-hidden="true" />Back to your list</Button> : (
              <>
                <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
                <Button type="button" onClick={save} disabled={!changed || saving} loading={saving}>{saving ? 'Saving…' : 'Save'}</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="Hall of Fame" onDiscard={onClose} />
    </>
  )
}

/** What a screen reader names an entry by in its buttons. */
function label(entry: HallEntry | HallHidden): string {
  if (entry.kind === 'hidden') return entry.text
  if (entry.kind === 'festival') return `${entry.series.name} ${editionDates(entry).year}`
  if (entry.kind === 'set') return `${hallSetName(entry)} at ${entry.show.title}`
  return entry.show.title
}

/** An entry as a row of text with its picture; links stay off here so a tap never leaves the editor. */
function EntryText({ entry }: { entry: HallEntry | HallHidden }) {
  if (entry.kind === 'hidden') {
    return (
      <span className="fame-editor-entry fame-hidden">
        <span className="fame-title">{entry.text}</span>
        <span className="fame-meta">{HIDDEN_NOTES[entry.reason]} Only you see it here.</span>
      </span>
    )
  }
  if (entry.kind === 'set') return <span className="fame-editor-entry" inert><SetRow entry={entry} /></span>
  if (entry.kind === 'festival') return <span className="fame-editor-entry" inert><FestivalRow entry={entry} /></span>
  return (
    <span className="fame-editor-entry fame-row">
      <ProfilePoster show={entry.show} sizes="48px" />
      <span className="fame-text">
        <span className="fame-title">{entry.show.title}</span>
        <span className="fame-meta">{formatUserTime(entry.show.date_time, '', entry.show.venue_time_zone)} · {entry.show.venue}</span>
      </span>
    </span>
  )
}
