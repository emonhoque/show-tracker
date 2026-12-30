'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import type { KeptData } from '@/app/api/profile/kept/route'

// The painting of a card is heavy, so it is loaded when somebody asks for the pictures.
const JournalPictures = dynamic(() => import('@/components/journal/JournalPictures').then((module) => module.JournalPictures), { ssr: false })

type Kind = 'journal' | 'stubs' | 'festivals'
const KINDS = ['journal', 'stubs', 'festivals'] as const satisfies readonly Kind[]
const OFF: Record<Kind, string> = { journal: 'The Journal is', stubs: 'Ticket stubs are', festivals: 'Dream festivals are' }
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const readKept = (signal: AbortSignal): Promise<KeptData | null> => fetch('/api/profile/kept', { cache: 'no-store', signal }).then((response) => (response.ok ? response.json() as Promise<KeptData> : null))

/**
 * Beside the export (V2.3.6): the pictures of the Journal, and, while a feature is off for the member, a way to delete what is kept of it. A member who
 * has neither is shown nothing.
 */
export function KeptThings() {
  const { showToast } = useToast()
  const [kept, setKept] = useState<KeptData | 'failed' | null>(null)
  const [pictures, setPictures] = useState(false)
  const [deleting, setDeleting] = useState<Kind | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback((signal: AbortSignal) => readKept(signal).then((data) => { if (!signal.aborted) setKept(data ?? 'failed') }).catch(() => { if (!signal.aborted) setKept('failed') }), [])
  useEffect(() => { const request = new AbortController(); void load(request.signal); return () => request.abort() }, [load])
  const years = useMemo(() => {
    const counts = new Map<string, number>()
    if (kept && kept !== 'failed') for (const { facts } of kept.journal.cards) counts.set(facts.day.slice(0, 4), (counts.get(facts.day.slice(0, 4)) ?? 0) + 1)
    return [...counts].sort(([a], [b]) => b.localeCompare(a))
  }, [kept])
  if (kept === 'failed') return <p className="text-sm text-muted-foreground">Whether you have Journal cards or Studio creations could not be read. Open this again to download their pictures.</p>
  if (!kept) return null
  const { journal, stubs, festivals } = kept
  const list = { journal: journal.cards, stubs: stubs.creations, festivals: festivals.creations }
  const words = { journal: count(journal.cards.length, 'Journal card'), stubs: count(stubs.creations.length, 'ticket stub'), festivals: count(festivals.creations.length, 'dream festival') }
  const removable = KINDS.filter((kind) => kept[kind].off && list[kind].length > 0)
  if (!journal.cards.length && !removable.length) return null
  const remove = async (kind: Kind) => {
    setBusy(true)
    setError('')
    try {
      // One after the other: each is deleted by itself, so what is gone stays gone when the connection is lost halfway.
      for (const { id, revision } of list[kind]) {
        const response = await fetch(`/api/${kind === 'journal' ? 'journal' : 'studio'}/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision }) })
        if (!response.ok && response.status !== 404) throw new Error('refused')
      }
      showToast({ title: `${words[kind]} deleted`, type: 'success', duration: 5000 })
      setDeleting(null)
    } catch { setError('Not everything could be deleted. Check your connection and try again.') }
    await load(new AbortController().signal)
    setBusy(false)
  }
  return (
    <section className="kept-things" aria-label="Journal and Studio">
      {journal.cards.length > 0 && (
        <div>
          <p>The words of your {words.journal} are in the file. Their pictures are downloaded by themselves.</p>
          <Button type="button" variant="outline" onClick={() => setPictures(true)}>Journal pictures</Button>
        </div>
      )}
      {removable.map((kind) => (
        <div key={kind}>
          <p>{OFF[kind]} off for you at the moment. Your {words[kind]} {list[kind].length === 1 ? 'is' : 'are'} kept.</p>
          <Button type="button" variant="outline" onClick={() => { setError(''); setDeleting(kind) }}>Delete {words[kind]}</Button>
        </div>
      ))}
      {pictures && <JournalPictures cards={journal.cards} years={years} onClose={() => setPictures(false)} />}
      {deleting && (
        <ConfirmDialog open onOpenChange={(open) => { if (!open) setDeleting(null) }} title={`Delete your ${words[deleting]}?`} description={deleting === 'journal' ? 'The cards, your words and the photos on them. This cannot be undone.' : 'Your ticket stubs and dream festivals. This cannot be undone.'}
          confirmLabel="Delete" loadingLabel="Deleting…" loading={busy} error={error || undefined} onConfirm={() => void remove(deleting)} />
      )}
    </section>
  )
}
