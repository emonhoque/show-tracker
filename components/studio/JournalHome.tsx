'use client'

import dynamic from 'next/dynamic'
import { useFeature } from '@/components/features/FeatureVisibility'
import { Gallery } from '@/components/journal/Gallery'
import { useJournalHost } from '@/components/journal/JournalHost'
import { ProfileShell } from '@/components/ProfileShell'

/** Its code comes only for members with Studio. */
const InStudio = dynamic(() => Promise.all([import('@/components/studio/StudioHome'), import('@/components/studio/StudioHost')]).then(([{ StudioHome }, { OwnStudio }]) => {
  const InStudio = ({ member }: { member: string }) => <OwnStudio member={member}><StudioHome first="journal" /></OwnStudio>
  return InStudio
}))

/** The Journal's own address: its cards inside Studio while the member has that, else the Journal as it always was. */
export function JournalHome() {
  const { member } = useJournalHost()
  return useFeature('studio') ? <InStudio member={member} /> : <ProfileShell title="Journal"><Gallery /></ProfileShell>
}
