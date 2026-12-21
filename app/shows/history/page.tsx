import type { Metadata } from 'next'
import { HistoryBuilder } from '@/components/shows/HistoryBuilder'

export const metadata: Metadata = { title: 'Past shows you went to' }

export default function Page() {
  return <HistoryBuilder />
}
