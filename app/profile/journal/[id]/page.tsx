import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { GET as readCard } from '@/app/api/journal/[id]/route'
import { FeaturePage } from '@/components/features/FeaturePage'
import { CardPage } from '@/components/journal/CardPage'
import { PageAnswers } from '@/lib/page-answers.server'

// The tab names no show: the title of a private card stays out of the browser's history.
export const metadata: Metadata = { title: 'Card' }

export default async function JournalCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { success, data: id } = z.uuid().safeParse((await params).id)
  if (!success) notFound()
  return (
    <FeaturePage feature="journal">
      <PageAnswers reads={[{ url: `/api/journal/${id}`, handler: readCard, params: { id } }]}><CardPage key={id} cardId={id} /></PageAnswers>
    </FeaturePage>
  )
}
