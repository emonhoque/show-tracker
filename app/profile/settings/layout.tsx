import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { GET as readCalendarSubscription } from '@/app/api/calendar/subscription/route'
import { GET as readNotificationPreferences } from '@/app/api/notifications/preferences/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readProfile } from '@/app/api/profile/route'
import SettingsWorkspace from '@/components/settings/SettingsWorkspace'
import { fromPhone, PageAnswers } from '@/lib/page-answers.server'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Settings') }

// A phone opens on the directory, which says of each category what is saved now: those three answers come with the page. A wider screen
// opens on a category and never shows them. A wrong guess about the screen costs three requests, nothing else.
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <PageAnswers reads={[
      { url: '/api/profile', handler: readProfile },
      ...(await fromPhone() ? [
        { url: '/api/notifications/preferences', handler: readNotificationPreferences },
        { url: '/api/calendar/subscription', handler: readCalendarSubscription },
        { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      ] : []),
    ]}>
      <SettingsWorkspace>{children}</SettingsWorkspace>
    </PageAnswers>
  )
}
