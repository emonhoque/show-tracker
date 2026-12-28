import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { FeaturePage } from '@/components/features/FeaturePage'
import { CardEditor } from '@/components/journal/editor/CardEditor'

export const metadata: Metadata = { title: 'Edit card' }

/** The editor. What it opens is mostly on the device already, a new card only there, so nothing is read ahead. */
export default async function EditCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { success, data: id } = z.uuid().safeParse((await params).id)
  if (!success) notFound()
  return <FeaturePage feature="journal"><CardEditor key={id} cardId={id} /></FeaturePage>
}
