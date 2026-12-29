'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Ellipsis, NotebookPen, Pencil, RotateCw, Share, Ticket, Trash2 } from 'lucide-react'
import { NotesDialog } from '@/components/journal/editor/NotesDialog'
import { loadLettering } from '@/components/journal/fonts'
import { useJournalHost } from '@/components/journal/JournalHost'
import { JournalShell } from '@/components/journal/JournalShell'
import { Button, IconButton } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { codeOf, type JournalCard } from '@/lib/journal/client'
import { photoIdsOf, textOf } from '@/lib/journal/document'
import { readDrafts, type Draft } from '@/lib/journal/drafts'
import { penOf } from '@/lib/journal/draw/canvas'
import { drawPicture } from '@/lib/journal/draw/card'
import { contrast, isDark } from '@/lib/journal/draw/color'
import { loadStamp, stampPicture } from '@/lib/journal/draw/stamp'
import { faceOf, fontOf } from '@/lib/journal/draw/type'
import { billOf, dayWords, placeOf } from '@/lib/journal/facts'
import { saveImage } from '@/lib/journal/image'
import { readCard } from '@/lib/journal/open'
import { Pictures } from '@/lib/journal/photos'
import { openingProblem, savingProblem } from '@/lib/journal/problems'
import { removeLater, UNDO_MS } from '@/lib/journal/removing'
import { saveCard } from '@/lib/journal/saving'
import { useFirstAnswer } from '@/lib/page-answers'

/** A finished card: its front, and the back with the longer words. */
export function CardPage({ cardId }: { cardId: string }) {
  const { member, api } = useJournalHost(), [found, setFound] = useState<{ card: Draft; pictures: Pictures; unsaved: boolean } | null>(null), [problem, setProblem] = useState<{ title: string; why: string; gone: boolean } | null>(null), [asked, setAsked] = useState(0)
  const first = useFirstAnswer<JournalCard>(`/api/journal/${cardId}`), given = first?.current && !asked ? first.data : null
  useEffect(() => {
    let left = false, made: Pictures | null = null
    void readCard(member, cardId, given ? { ...api, card: async () => given } : api).then(async ({ draft, photos }) => {
      const pictures = made = new Pictures()
      for (const [id, photo] of photos) pictures.add(id, photo)
      const [drafts] = await Promise.all([readDrafts(member).catch(() => []), loadLettering([JSON.stringify(draft.facts), ...textOf(draft.layout)].join(' ')), loadStamp(draft.facts).catch(() => {}), pictures.show(photoIdsOf(draft.layout))])
      if (left) { pictures.end(); return }
      setFound({ card: draft, pictures, unsaved: drafts.some((one) => one.cardId === cardId) })
    }).catch((error) => { const code = codeOf(error); if (!left) setProblem({ title: code === 'not_found' ? 'There is no such card' : 'This card could not be opened', why: openingProblem(code), gone: code === 'not_found' }) })
    return () => { left = true; made?.end(); setFound(null) }
  }, [api, asked, cardId, given, member])
  if (problem) return <JournalShell title="Journal"><ErrorState title={problem.title} description={problem.why} onRetry={problem.gone ? undefined : () => { setProblem(null); setAsked(asked + 1) }} /></JournalShell>
  if (!found) return <JournalShell title="Card"><div className="jv" role="status" aria-label="Opening the card"><div className="jv-turn"><Skeleton className="size-full rounded-sm" /></div></div></JournalShell>
  return <Card key={cardId} {...found} onChanged={(card, unsaved) => setFound({ ...found, card, unsaved })} />
}

function Card({ card, pictures, unsaved, onChanged }: { card: Draft; pictures: Pictures; unsaved: boolean; onChanged: (card: Draft, unsaved: boolean) => void }) {
  const { member, api, go } = useJournalHost(), { showToast } = useToast(), { cardId, facts, layout, showId, notes } = card, [paper] = layout.colors
  const [turned, setTurned] = useState(false), [writing, setWriting] = useState<string | null>(null), [saving, setSaving] = useState(false), [error, setError] = useState(''), [leaving, setLeaving] = useState(false), [making, setMaking] = useState(false)
  const { long } = dayWords(facts.day), front = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    document.body.style.setProperty('--jv-tint', paper)
    return () => { document.body.style.removeProperty('--jv-tint') }
  }, [paper])
  useEffect(() => {
    const drawn = drawPicture({ layout, facts, photo: pictures.get }, Math.min(1296, Math.round(Math.min(window.innerWidth, 560) * (window.devicePixelRatio || 1)))), here = front.current!
    here.width = drawn.width
    here.height = drawn.height
    penOf(here).drawImage(drawn, 0, 0)
  }, [facts, layout, pictures])

  const flip = () => setTurned(!turned)
  // With unfinished changes on this device, the words belong to them and are written in the editor.
  const write = () => { if (unsaved) go({ at: 'edit', id: cardId }); else { setError(''); setWriting(notes) } }
  const closeNotes = () => { if (writing !== null && writing !== notes) setLeaving(true); else setWriting(null) }
  async function saveNotes() {
    if (writing === null) return
    if (writing === notes) { setWriting(null); return }
    setSaving(true)
    const outcome = await saveCard({ member, api, pictures, draft: { ...card, notes: writing, change: card.change + 1, updatedAt: new Date().toISOString() } })
    setSaving(false)
    if (outcome.state === 'saved') { onChanged({ ...outcome.draft, baseRevision: outcome.result.revision, saving: undefined }, false); setWriting(null); setTurned(true); return }
    onChanged(card, true)
    setError(outcome.state === 'kept' ? savingProblem(outcome.why).replace('Tap Done again', 'Tap Save again').replace('Try Done again', 'Try Save again') : 'This card was changed elsewhere meanwhile. Your words are kept on this device. Choose Edit to finish them.')
  }
  async function image() {
    setMaking(true)
    try { if (await saveImage({ layout, facts, photo: pictures.get }) === 'downloaded') showToast({ title: 'Image saved', type: 'success' }) } catch { showToast({ title: 'The image could not be made. Try again.', type: 'error' }) }
    setMaking(false)
  }
  function remove() {
    const undo = removeLater({ id: cardId, revision: card.baseRevision }, api, (why) => showToast({ title: why === 'offline' ? 'The card is still there: there was no connection.' : why === 'revision' ? 'The card is still there: it was changed elsewhere meanwhile.' : 'The card could not be deleted. It is still there.', type: 'error' }))
    showToast({ title: 'Card deleted', type: 'info', duration: UNDO_MS - 300, action: { label: 'Undo', onPress: undo } })
    go({ at: 'journal' }, true)
  }
  const stamp = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return
    const x = penOf(canvas), picture = stampPicture(facts, 2)
    x.clearRect(0, 0, 384, 384)
    // A stamp is inked on light paper.
    if (isDark(paper)) { x.fillStyle = '#f4efe3'; x.beginPath(); x.roundRect(0, 0, 384, 384, 14); x.fill() }
    if (picture) x.drawImage(picture, 12, 12, 360, 360)
  }, [facts, paper])

  const [, ink, accent] = layout.colors, name = layout.pieces.find((piece) => piece.kind === 'text' && piece.slot === 'name')
  const face = faceOf(name?.kind === 'text' ? name.font : 'wide').id, back = { '--jv-paper': paper, '--jv-ink': ink, '--jv-accent': contrast(accent, paper) > 3.4 ? accent : ink } as React.CSSProperties
  const words = textOf(layout).filter((text) => text.trim() !== facts.showName)
  return (
    <JournalShell title={facts.showName} actions={(
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={write}><NotebookPen />Write on the back</DropdownMenuItem>
          {showId && <DropdownMenuItem onSelect={() => go({ at: 'show', showId })}><Ticket />Open the show</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 />Delete the card</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )}>
      <div className="jv">
        <div className="jv-turn" onClick={(event) => { if (!(event.target as HTMLElement).closest('button, .jv-words')) flip() }}>
          <div className="jv-leaf" data-turned={turned || undefined}>
            <div className="jv-front" inert={turned}><canvas ref={front} role="img" aria-label={[`Card for ${facts.showName}, ${long}`, ...words].join('. ')} /></div>
            <div className="jv-back" style={back} inert={!turned}>
              <header>
                <div><h2 style={{ font: fontOf(face, 40, true) }}>{facts.showName}</h2><p>{dayWords(facts.day).full}</p><p>{placeOf(facts)}</p></div>
                <canvas ref={stamp} width={384} height={384} role="img" aria-label={`Passport stamp, ${facts.venue}`} />
              </header>
              {notes.trim() ? <div className="jv-words" style={{ font: fontOf('book', 20) }} tabIndex={0} role="group" aria-label="Your words">{notes}</div> : <button type="button" className="jv-lines" onClick={write}><span><Pencil aria-hidden="true" />Write something</span></button>}
              {facts.artists.length > 0 && <footer>{billOf(facts.artists, 9).join(', ')}</footer>}
            </div>
          </div>
        </div>
        {!showId && <p className="jv-note">This show is no longer in Show Tracker. The card is yours to keep.</p>}
        {unsaved && <p className="jv-note">You have changes to this card that are not saved. They are kept on this device.</p>}
        <div className="jv-acts">
          <Button variant="outline" onClick={flip}><RotateCw aria-hidden="true" />{turned ? 'Front' : 'Back'}</Button>
          <Button variant="outline" onClick={() => go({ at: 'edit', id: cardId })}><Pencil aria-hidden="true" />{unsaved ? 'Finish' : 'Edit'}</Button>
          <Button onClick={() => void image()} loading={making}>{!making && <Share aria-hidden="true" />}Save image</Button>
        </div>
        <p className="sr-only" aria-live="polite">{turned ? 'Back of the card' : 'Front of the card'}</p>
      </div>
      <NotesDialog open={writing !== null} value={writing ?? ''} onChange={setWriting} onClose={() => { if (!saving) closeNotes() }} error={error}
        actions={<><Button variant="outline" disabled={saving} onClick={closeNotes}>Cancel</Button><Button loading={saving} onClick={() => void saveNotes()}>Save</Button></>} />
      <DiscardConfirmDialog open={leaving} unsaved={writing !== null && writing !== notes} onOpenChange={setLeaving} subject="entry" onDiscard={() => { setLeaving(false); setWriting(null) }} />
    </JournalShell>
  )
}
