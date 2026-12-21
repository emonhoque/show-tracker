import type { Metadata } from 'next'
import { HistoryBuilder } from '@/components/shows/HistoryBuilder'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Past shows you went to') }

export default function Page() {
  return <HistoryBuilder />
}
