import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { FeaturePage } from '@/components/features/FeaturePage'
import { FestivalPage } from '@/components/studio/FestivalEditor'

export const metadata: Metadata = { title: 'Dream festival' }

export default async function DreamFestivalPage({ params }: { params: Promise<{ id: string }> }) {
  const { success, data: id } = z.uuid().safeParse((await params).id)
  if (!success) notFound()
  return <FeaturePage feature="studio"><FestivalPage key={id} id={id} /></FeaturePage>
}
