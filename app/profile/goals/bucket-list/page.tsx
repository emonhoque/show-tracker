import type { Metadata } from 'next'
import { ProfileShell } from '@/components/ProfileShell'
import { BucketList } from '@/components/bucket-list/BucketList'

export const metadata: Metadata = { title: 'Bucket list' }

export default function BucketListPage() {
  return (
    <ProfileShell title="Bucket list">
      <BucketList />
    </ProfileShell>
  )
}
