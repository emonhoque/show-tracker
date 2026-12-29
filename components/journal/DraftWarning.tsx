'use client'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** "1 unfinished card with 8 photos is only on this device." */
export function draftsSentence({ cards, photos }: { cards: number; photos: number }): string {
  return `${count(cards, 'unfinished card')}${photos ? ` with ${count(photos, 'photo')}` : ''} ${cards === 1 ? 'is' : 'are'} only on this device. Signing out deletes ${cards === 1 ? 'it' : 'them'}.`
}

/** What a sign-out would lose: unfinished cards, changes that were not saved here or in other tabs, and an import review half done. */
export interface AtRisk { cards: number; photos: number; here: boolean; elsewhere: boolean; review: boolean }

export function lossSentence({ cards, photos, here, elsewhere, review }: AtRisk): string {
  const where = here && elsewhere ? 'This tab and another one have' : here ? 'This tab has' : 'Another tab has'
  return [
    here || elsewhere ? `${where} changes that are not saved. Signing out ends the session in every tab and discards them.` : '',
    review ? 'Your unfinished import review is only on this device. Signing out discards it.' : '',
    cards ? draftsSentence({ cards, photos }) : '',
  ].filter(Boolean).join(' ')
}

/**
 * The question before a sign-out that would lose something. A member signs out in six places, which all call
 * lib/sign-out-client.ts; the question is asked there, so this dialog brings itself onto the page and leaves it again.
 */
export function askToLose(atRisk: AtRisk): Promise<boolean> {
  return new Promise((resolve) => {
    const place = document.body.appendChild(document.createElement('div')), root = createRoot(place), asked = document.activeElement
    const answer = (leave: boolean) => {
      resolve(leave)
      // After the dialog's own closing: it needs its place until then.
      setTimeout(() => { root.unmount(); place.remove(); if (!leave && asked instanceof HTMLElement && asked.isConnected) asked.focus() }, 400)
    }
    root.render(<Warning cardsOnly={!atRisk.here && !atRisk.elsewhere && !atRisk.review} sentence={lossSentence(atRisk)} onAnswer={answer} />)
  })
}

function Warning({ cardsOnly, sentence, onAnswer }: { cardsOnly: boolean; sentence: string; onAnswer: (leave: boolean) => void }) {
  const [open, setOpen] = useState(true)
  const close = (leave: boolean) => { if (open) { setOpen(false); onAnswer(leave) } }
  return (
    <ConfirmDialog open={open} onOpenChange={(next) => { if (!next) close(false) }} title={cardsOnly ? 'Delete unfinished cards?' : 'Sign out without saving?'} description={sentence}
      confirmLabel={cardsOnly ? 'Sign out and delete' : 'Sign out anyway'} cancelLabel="Stay" onConfirm={() => close(true)} onCloseAutoFocus={(event) => event.preventDefault()} />
  )
}
