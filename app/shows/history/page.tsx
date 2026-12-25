import type { Metadata } from 'next'
import { HistoryBuilder } from '@/components/shows/HistoryBuilder'
import { PageAnswers } from '@/lib/page-answers.server'
import { unmarkedListUrl } from '@/lib/show-list-filters'
import { GET as readPast } from '@/app/api/shows/past/route'

export const metadata: Metadata = { title: 'Past shows you went to' }

export default function Page() {
  return <PageAnswers reads={[{ url: unmarkedListUrl(), handler: readPast }]}><HistoryBuilder /></PageAnswers>
}
