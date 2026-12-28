'use client'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** "1 unfinished card with 8 photos is only on this device." */
export function draftsSentence({ cards, photos }: { cards: number; photos: number }): string {
  return `${count(cards, 'unfinished card')}${photos ? ` with ${count(photos, 'photo')}` : ''} ${cards === 1 ? 'is' : 'are'} only on this device. Signing out deletes ${cards === 1 ? 'it' : 'them'}.`
}

/**
 * The question before a sign-out that would delete unfinished journal cards. A member signs out in six places, which all call
 * lib/sign-out-client.ts; the question is asked there, so this dialog brings itself onto the page and leaves it again.
 */
export function askToLeaveDrafts(unfinished: { cards: number; photos: number }): Promise<boolean> {
  return new Promise((resolve) => {
    const place = document.body.appendChild(document.createElement('div')), root = createRoot(place), asked = document.activeElement
    const answer = (leave: boolean) => {
      resolve(leave)
      // After the dialog's own closing: it needs its place until then.
      setTimeout(() => { root.unmount(); place.remove(); if (!leave && asked instanceof HTMLElement && asked.isConnected) asked.focus() }, 400)
    }
    root.render(<Warning sentence={draftsSentence(unfinished)} onAnswer={answer} />)
  })
}

function Warning({ sentence, onAnswer }: { sentence: string; onAnswer: (leave: boolean) => void }) {
  const [open, setOpen] = useState(true)
  const close = (leave: boolean) => { if (open) { setOpen(false); onAnswer(leave) } }
  return (
    <ConfirmDialog open={open} onOpenChange={(next) => { if (!next) close(false) }} title="Delete unfinished cards?" description={sentence}
      confirmLabel="Sign out and delete" cancelLabel="Stay" onConfirm={() => close(true)} onCloseAutoFocus={(event) => event.preventDefault()} />
  )
}
