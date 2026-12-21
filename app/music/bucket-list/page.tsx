import type { Metadata } from 'next'
import { BucketList } from '@/components/bucket-list/BucketList'

export const metadata: Metadata = { title: 'Bucket list' }

export default function Page() {
  return <BucketList />
}
