'use client'

import { useMemo, type ComponentProps } from 'react'
import { JournalHostProvider, type JournalHost } from '@/components/journal/JournalHost'
import { PicturesDialog } from '@/components/journal/PicturesDialog'
import { serverJournal } from '@/lib/journal/client'
import './journal.css'

/** "Download pictures" outside the Journal, for a member who may not have it at the moment. Nothing in it leads to a page of the Journal. */
export function JournalPictures(props: ComponentProps<typeof PicturesDialog>) {
  const host = useMemo<JournalHost>(() => ({ member: '', api: serverJournal, go: () => {} }), [])
  return <JournalHostProvider value={host}><PicturesDialog {...props} /></JournalHostProvider>
}
