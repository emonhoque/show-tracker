import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { FeaturePage } from '@/components/features/FeaturePage'
import { TicketPage } from '@/components/studio/TicketPage'

export const metadata: Metadata = { title: 'Ticket' }

/** The ticket of the show in the address (`?show=`), to be torn. */
export default async function NewStubPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { success, data: show } = z.uuid().safeParse((await searchParams).show)
  if (!success) notFound()
  return <FeaturePage feature="studio"><TicketPage key={show} showId={show} /></FeaturePage>
}
