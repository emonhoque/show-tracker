import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { FeaturePage } from '@/components/features/FeaturePage'
import { StubPage } from '@/components/studio/StubPage'

// The tab names no show: what a member keeps stays out of the browser's history.
export const metadata: Metadata = { title: 'Ticket stub' }

export default async function TicketStubPage({ params }: { params: Promise<{ id: string }> }) {
  const { success, data: id } = z.uuid().safeParse((await params).id)
  if (!success) notFound()
  return <FeaturePage feature="studio"><StubPage key={id} id={id} /></FeaturePage>
}
