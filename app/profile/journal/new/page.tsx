import type { Metadata } from 'next'
import { z } from 'zod'
import { GET as readJournal } from '@/app/api/journal/route'
import { FeaturePage } from '@/components/features/FeaturePage'
import { NewCard } from '@/components/journal/NewCard'
import { PageAnswers } from '@/lib/page-answers.server'

export const metadata: Metadata = { title: 'New card' }

/** The beginning of a card, for the show in the address (`?show=`) or for the night the member picks. */
export default async function NewCardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const show = z.uuid().safeParse((await searchParams).show)
  return (
    <FeaturePage feature="journal">
      <PageAnswers reads={[{ url: '/api/journal', handler: readJournal }]}><NewCard key={show.data} showId={show.data} /></PageAnswers>
    </FeaturePage>
  )
}
