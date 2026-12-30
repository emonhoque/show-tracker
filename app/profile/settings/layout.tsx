import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { GET as readCalendarSubscription } from '@/app/api/calendar/subscription/route'
import { GET as readCorrections } from '@/app/api/corrections/route'
import { GET as readNotificationPreferences } from '@/app/api/notifications/preferences/route'
import { GET as readNameSharing } from '@/app/api/profile/attendance-name-sharing/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readProfile } from '@/app/api/profile/route'
import SettingsWorkspace from '@/components/settings/SettingsWorkspace'
import { fromPhone, PageAnswers } from '@/lib/page-answers.server'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Settings') }

// The Board says of each section what is saved now. On a phone, where a request takes longest, those answers come with the page; a wider
// screen asks for them, so that opening an administration page does not wait for them.
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <PageAnswers reads={[
      { url: '/api/profile', handler: readProfile },
      ...(await fromPhone() ? [
        { url: '/api/notifications/preferences', handler: readNotificationPreferences },
        { url: '/api/calendar/subscription', handler: readCalendarSubscription },
        { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
        { url: '/api/profile/attendance-name-sharing', handler: readNameSharing },
        { url: '/api/corrections', handler: readCorrections },
      ] : []),
    ]}>
      <SettingsWorkspace>{children}</SettingsWorkspace>
    </PageAnswers>
  )
}
