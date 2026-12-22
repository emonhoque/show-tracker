import type { Metadata } from 'next'
import { BucketList } from '@/components/bucket-list/BucketList'
import '../../shows/shows.css'

export const metadata: Metadata = { title: 'Bucket list' }

export default function Page() {
  return <BucketList />
}
