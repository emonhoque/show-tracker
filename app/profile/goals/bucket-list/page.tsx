import type { Metadata } from 'next'
import { FeaturePage } from '@/components/features/FeaturePage'
import { ProfileShell } from '@/components/ProfileShell'
import { BucketList } from '@/components/bucket-list/BucketList'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readBucketList } from '@/app/api/bucket-list/route'

export const metadata: Metadata = { title: 'Bucket list' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

export default function BucketListPage() {
  return (
    <FeaturePage feature="bucket_list">
      <ProfileShell title="Bucket list">
        <PageAnswers reads={[{ url: '/api/bucket-list', handler: readBucketList }]}><BucketList /></PageAnswers>
      </ProfileShell>
    </FeaturePage>
  )
}
