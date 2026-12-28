'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Clock, Ellipsis, Image as Photo, List, Move, NotebookPen, Redo2, Scan, Share, Sticker, Trash2, Type, Undo2 } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { loadLettering } from '@/components/journal/fonts'
import { useJournalHost } from '@/components/journal/JournalHost'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { IMAGE_ACCEPT } from '@/lib/image-limits'
import { codeOf } from '@/lib/journal/client'
import { photoIdsOf, textOf, type Piece } from '@/lib/journal/document'
import { discardDraft, dropDraft, keepDraft, type Draft } from '@/lib/journal/drafts'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { forgetMeasures } from '@/lib/journal/draw/type'
import { isChoosable, isPlaced, nameOf } from '@/lib/journal/edit'
import { dayWords } from '@/lib/journal/facts'
import { previewOf, saveImage } from '@/lib/journal/image'
import { handOver, moveDraft, openCard, type Opening } from '@/lib/journal/open'
import { Pictures } from '@/lib/journal/photos'
import { openingProblem, savingProblem } from '@/lib/journal/problems'
import { saveDraft } from '@/lib/journal/save'
import { readShelf, shelveCard } from '@/lib/journal/shelf'
import { Dock, LeftSide, RightSide, Sheet, Strip } from './Chrome'
import { ToolsProvider, type Tools } from './context'
import { NotesDialog } from './NotesDialog'
import { letPull } from './pull'
import { Editor } from './session'
import { Stage } from './stage'
import './editor.css'

/** The editor of one card, over the whole screen. */
export function CardEditor({ cardId }: { cardId: string }) {
  const { member, api, go } = useJournalHost(), { showToast } = useToast(), onPage = useIsClient()
  const [editor, setEditor] = useState<Editor | null>(null), [problem, setProblem] = useState<string | null>(null), [tries, setTries] = useState(0)
  const opening = useRef<{ of: string; answer: Promise<Opening> } | null>(null)

  useEffect(() => {
    let left = false, made: Editor | null = null
    const of = `${cardId}|${tries}`
    // Once per try: what was handed over by the page before is given out only once.
    if (opening.current?.of !== of) opening.current = { of, answer: openCard(member, cardId, api) }
    void opening.current.answer.then(async (opened) => {
      if (left) return
      if ('saved' in opened) { showToast({ title: 'Card saved', type: 'success' }); go({ at: 'card', id: cardId }, true); return }
      const pictures = new Pictures(), { draft, photos, changed } = opened
      for (const [id, photo] of photos) pictures.add(id, photo)
      await Promise.all([loadLettering([JSON.stringify(draft.facts), ...textOf(draft.layout)].join(' ')), loadStamp(draft.facts).catch(() => {}), pictures.show(photoIdsOf(draft.layout))])
      if (left) { pictures.end(); return }
      made = new Editor(member, draft, pictures, changed)
      setEditor(made)
      void made.findPoster()
    }).catch((error) => { if (!left) setProblem(openingProblem(codeOf(error))) })
    return () => {
      left = true
      const gone = made
      if (gone) void gone.keep(true).finally(() => gone.end())
      setEditor(null)
    }
  }, [api, cardId, go, member, showToast, tries])

  if (!onPage) return null
  return createPortal(
    editor ? <Open key={cardId} editor={editor} /> : (
      <div className="je" data-waiting="">
        {problem ? <div className="je-problem"><ErrorState titleAs="h1" title="This card could not be opened" description={problem} onRetry={() => { setProblem(null); setTries(tries + 1) }} /><Button variant="outline" onClick={() => go({ at: 'journal' }, true)}>Back to your Journal</Button></div>
          : <Spinner label="Opening the card" />}
      </div>
    ), document.body)
}

type Question = 'notes' | 'pieces' | 'discard' | { at: 'changed'; revision: number } | { at: 'exists'; cardId: string }
const HINTS = 'st:journal-hints'
/** Told once on this device. */
function firstTime(hint: string): boolean {
  try {
    const told = (localStorage.getItem(HINTS) ?? '').split(' ')
    if (told.includes(hint)) return false
    localStorage.setItem(HINTS, [...told, hint].join(' ').trim())
    return true
  } catch { return false }
}

function Open({ editor }: { editor: Editor }) {
  const { member, api, go } = useJournalHost(), { showToast } = useToast(), wide = useMediaQuery('(min-width: 1100px)')
  const state = useSyncExternalStore(editor.subscribe, editor.read, editor.read), { facts } = editor
  const root = useRef<HTMLElement>(null), place = useRef<HTMLDivElement>(null), files = useRef<HTMLInputElement>(null), stage = useRef<Stage | null>(null), isWide = useRef(wide)
  const [closer, setCloser] = useState(false), [said, setSaid] = useState(''), [question, setQuestion] = useState<Question | null>(null), [full, setFull] = useState<'member' | 'store' | null>(null)
  const [saving, setSaving] = useState<{ done: number; all: number } | null>(null)
  const isNew = editor.current().baseRevision === 0
  useUnsavedGuard(state.kept !== 'kept' || saving !== null)

  // ---- The place on the screen
  useEffect(() => {
    const shell = document.querySelector('.app-shell'), html = document.documentElement, { overflow } = html.style
    shell?.setAttribute('inert', '')
    html.style.overflow = 'hidden'
    return () => { shell?.removeAttribute('inert'); html.style.overflow = overflow }
  }, [])
  useEffect(() => {
    // The keyboard of a phone: the editor takes the height that is left above it.
    const seen = window.visualViewport, here = root.current!
    if (!seen) return
    const fit = () => {
      const up = window.innerHeight - seen.height > 120 && seen.scale < 1.05
      here.toggleAttribute('data-keyboard', up)
      here.style.height = up ? `${seen.height}px` : ''
      here.style.transform = up ? `translateY(${seen.offsetTop}px)` : ''
    }
    seen.addEventListener('resize', fit)
    seen.addEventListener('scroll', fit)
    return () => { seen.removeEventListener('resize', fit); seen.removeEventListener('scroll', fit) }
  }, [])
  useEffect(() => { isWide.current = wide; stage.current?.fit() }, [wide])

  const pick = useCallback(() => files.current?.click(), [])
  useEffect(() => {
    editor.tellThrough({ say: setSaid, tell: (title, undo) => { setSaid(''); showToast({ title, type: 'info', duration: undo ? 5000 : 3000, ...(undo && { action: { label: 'Undo', onPress: undo } }) }) } })
    const made = stage.current = new Stage(place.current!, editor, { onCloser: setCloser, wide: () => isWide.current, pickPhoto: pick }), noPull = letPull(root.current!, editor, () => stage.current)
    made.focus()
    // A letter that was not used before brings its font along.
    const lettered = () => { forgetMeasures(); made.redraw() }, keep = () => { if (document.hidden) void editor.keep() }, leave = () => void editor.keep()
    document.fonts.addEventListener('loadingdone', lettered)
    document.addEventListener('visibilitychange', keep)
    window.addEventListener('pagehide', leave)
    return () => {
      made.end(); noPull(); stage.current = null
      document.fonts.removeEventListener('loadingdone', lettered)
      document.removeEventListener('visibilitychange', keep)
      window.removeEventListener('pagehide', leave)
    }
  }, [editor, pick, showToast])
  useEffect(() => { let left = false; void readShelf(member, api).then(({ storage }) => { if (!left) setFull(storage.photosAllowed ? null : storage.reason) }).catch(() => {}); return () => { left = true } }, [api, member])
  const withPhotos = state.photos.length > 0
  // So that the browser does not clear the drafts when the device is short of room.
  useEffect(() => { if (withPhotos) void navigator.storage?.persist?.().catch(() => {}) }, [withPhotos])
  useEffect(() => {
    const piece = editor.chosen
    if (!piece) return
    if (editor.isPlaced(piece)) { if (piece.kind === 'photo' && piece.photo && firstTime('photo')) editor.telling.tell('Drag the photo to move it in its frame') }
    else if (firstTime('piece')) editor.telling.tell('Drag to move. Pull the round corner to size and turn.')
  }, [editor, state.selected])

  const surprise = useCallback(() => { editor.surprise(); stage.current?.deal() }, [editor])
  const tools = useMemo<Tools>(() => ({ editor, pick, wide, full, surprise }), [editor, pick, wide, full, surprise])

  // ---- Leaving
  async function finish(start?: Draft) {
    editor.endWriting()
    editor.select(null)
    if (!start && !editor.changed && !isNew) { go({ at: 'card', id: editor.current().cardId }, true); return }
    setSaving({ done: 0, all: photoIdsOf(editor.state.layout).length + 1 })
    editor.pause(true)
    let picture: Blob | null = null
    const outcome = await saveDraft(start ?? editor.current(), {
      api, photos: editor.pictures.photos, keep: (draft) => keepDraft(member, draft, editor.pictures.photos), drop: dropDraft, onProgress: (done, all) => setSaving({ done, all }),
      async preview({ layout }) {
        await editor.pictures.show(photoIdsOf(layout))
        picture = await previewOf({ layout, facts, photo: editor.pictures.get })
        return picture.arrayBuffer()
      },
    })
    setSaving(null)
    if (outcome.state === 'saved') {
      const { draft, result } = outcome, unused = draft.photos.filter((id) => id !== draft.poster && !result.photoIds.includes(id)).length
      const preview: Blob = picture ?? await previewOf({ layout: draft.layout, facts, photo: editor.pictures.get })
      shelveCard(member, { id: result.cardId, showId: draft.showId, revision: result.revision, facts, previewUrl: URL.createObjectURL(preview), updatedAt: new Date().toISOString() })
      handOver(member, { draft: { ...draft, baseRevision: result.revision, photos: [...result.photoIds], sent: [...result.photoIds], spare: [], saving: undefined, earlier: undefined }, photos: new Map(editor.pictures.photos), changed: false })
      showToast({ title: 'Card saved', type: 'success', ...(unused > 0 && { description: unused === 1 ? 'The photo you did not use was not kept.' : `The ${unused} photos you did not use were not kept.`, duration: 5000 }) })
      go({ at: 'card', id: result.cardId }, true)
      return
    }
    editor.pause(false)
    editor.adopt(outcome.draft)
    if (outcome.state === 'changed') setQuestion({ at: 'changed', revision: outcome.revision })
    else if (outcome.state === 'exists') setQuestion({ at: 'exists', cardId: outcome.cardId })
    else showToast({ title: savingProblem(outcome.why), type: 'error', duration: 10_000 })
  }
  async function discard() {
    await editor.keep(true)
    editor.pause(true)
    const { cardId } = editor.current()
    const undo = await discardDraft(member, cardId).catch(() => null)
    if (!undo) { editor.pause(false); showToast({ title: 'The draft could not be deleted. Try again.', type: 'error' }); return }
    if (!isNew) { go({ at: 'card', id: cardId }, true); return }
    showToast({ title: 'Draft deleted', type: 'info', duration: 5000, action: { label: 'Undo', onPress: () => void undo().catch(() => false) } })
    go({ at: 'journal' }, true)
  }
  async function replaceOther(cardId: string) {
    setQuestion(null)
    try {
      const other = await api.card(cardId), before = editor.current(), moved = moveDraft(before, cardId, other.revision)
      // Under its new number first, so there is no moment without a draft on the device.
      if (await keepDraft(member, moved, editor.pictures.photos).catch(() => false)) await dropDraft(before.cardId)
      editor.adopt(moved)
      await finish(moved)
    } catch (error) { showToast({ title: savingProblem(codeOf(error)), type: 'error', duration: 10_000 }) }
  }

  const { long } = dayWords(facts.day)
  const line = state.kept === 'failed' ? 'Not kept, no room on this device' : !editor.changed ? [facts.venue, long].filter(Boolean).join(', ') : state.kept === 'keeping' ? 'Saving on this device' : 'Draft kept on this device'
  const pieces = question === 'pieces' ? state.layout.pieces.filter((piece): piece is Piece => isChoosable(piece, state.layout)).reverse() : []
  const canLoosen = !state.layout.loose && state.layout.pieces.some((piece) => isPlaced(piece, state.layout))
  return (
    <ToolsProvider value={tools}>
      <section ref={root} className="je" aria-label="Card editor" data-wide={wide || undefined}>
        <span className="status-bar-edge" aria-hidden="true" />
        <div className="je-all" inert={saving !== null}>
          <header className="je-bar">
            <IconButton label="Undo" disabled={!state.canUndo} onClick={() => editor.travel(-1)}><Undo2 /></IconButton>
            {wide && <IconButton label="Redo" disabled={!state.canRedo} onClick={() => editor.travel(1)}><Redo2 /></IconButton>}
            <div><h1>{facts.showName}</h1><p data-bad={state.kept === 'failed' || undefined}>{line}</p></div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!wide && <DropdownMenuItem disabled={!state.canRedo} onSelect={() => editor.travel(1)}><Redo2 />Redo</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => { editor.endWriting(); setQuestion('notes') }}><NotebookPen />Write on the back</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { editor.endWriting(); setQuestion('pieces') }}><List />Everything on the card</DropdownMenuItem>
                {canLoosen && <DropdownMenuItem onSelect={() => editor.loosen()}><Move />Arrange freely</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => { editor.endWriting(); void saveImage(editor.view()).catch(() => showToast({ title: 'The image could not be made. Try again.', type: 'error' })) }}><Share />Save image</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => go({ at: 'journal' }, true)}><Clock />Finish later</DropdownMenuItem>
                {isNew ? <DropdownMenuItem variant="destructive" onSelect={() => void discard()}><Trash2 />Delete the draft</DropdownMenuItem>
                  : editor.changed && <DropdownMenuItem variant="destructive" onSelect={() => setQuestion('discard')}><Trash2 />Discard changes</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button onClick={() => void finish()}>Done</Button>
          </header>
          {wide && <LeftSide />}
          <div ref={place} className="je-stage" tabIndex={-1} role="group" aria-label="The card" aria-describedby="je-keys">
            <p id="je-keys" className="sr-only">Tab goes from piece to piece. Arrow keys move the chosen piece, plus and minus change its size, square brackets turn it, Enter changes its words or photo, Delete removes it.</p>
            {closer && !state.writing && <Button variant="outline" className="je-whole" onClick={() => stage.current?.whole()}><Scan aria-hidden="true" />Whole card</Button>}
          </div>
          {wide ? <RightSide /> : <><Sheet /><Strip />{!state.writing && <Dock />}</>}
        </div>
        <input ref={files} type="file" accept={IMAGE_ACCEPT} multiple hidden aria-label="Photos" onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ''; void editor.addFiles(chosen) }} />
        <p className="sr-only" aria-live="polite">{said}</p>
        {saving && <div className="je-saving" role="status"><Spinner size="lg" /><p>{saving.done < saving.all - 1 ? `Saving photo ${saving.done + 1} of ${saving.all - 1}` : 'Saving your card'}</p></div>}
      </section>

      <NotesDialog open={question === 'notes'} value={state.notes} onChange={(notes) => editor.set({ notes })} onClose={() => { editor.commit(); setQuestion(null) }} />
      <Dialog open={question === 'pieces'} onOpenChange={() => setQuestion(null)}>
        <DialogContent size="picker">
          <DialogHeader><DialogTitle>Everything on the card</DialogTitle><DialogDescription>From the top to the bottom. Choose one to change it.</DialogDescription></DialogHeader>
          <DialogBody>
            <ul className="je-list">
              {pieces.map((piece) => { const Icon = piece.kind === 'photo' ? Photo : piece.kind === 'text' ? Type : Sticker; return <li key={piece.id}><Button variant="ghost" onClick={() => { editor.select(piece.id); setQuestion(null) }}><Icon aria-hidden="true" /><span>{nameOf(piece)}</span></Button></li> })}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={question === 'discard'} onOpenChange={() => setQuestion(null)} title="Discard changes?" description="The card stays as it was saved. What you changed since is deleted from this device." confirmLabel="Discard" cancelLabel="Keep editing" onConfirm={() => { setQuestion(null); void discard() }} />
      {typeof question === 'object' && question && (
        <Dialog open onOpenChange={() => setQuestion(null)}>
          <DialogContent size="confirm">
            <DialogHeader>
              <DialogTitle>{question.at === 'changed' ? 'This card was changed elsewhere' : 'There is already a card for this show'}</DialogTitle>
              <DialogDescription>{question.at === 'changed' ? 'It was saved in another window or on another device while you had it open here. Which one do you want to keep?' : 'A show has one card. You can open that card, and this draft stays on this device, or replace it with this one.'}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              {question.at === 'changed' ? (
                <>
                  <Button variant="outline" onClick={() => { setQuestion(null); void discard() }}>Use the other one</Button>
                  <Button onClick={() => { const draft = editor.current(), next = { ...draft, baseRevision: question.revision, change: draft.change + 1 }; setQuestion(null); editor.adopt(next); void finish(next) }}>Keep this one</Button>
                </>
              ) : (
                <>
                  <Button variant="outline" onClick={() => go({ at: 'card', id: question.cardId }, true)}>Open that card</Button>
                  <Button onClick={() => void replaceOther(question.cardId)}>Replace it</Button>
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </ToolsProvider>
  )
}
