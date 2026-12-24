import type { Metadata } from 'next'
import { GET as readNotifications } from '@/app/api/notifications/route'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import { firstFeedUrl } from '@/lib/notifications/feed'
import { PageAnswers } from '@/lib/page-answers.server'
import '../shows/shows.css'
import '@/components/notifications/notifications.css'

export const metadata: Metadata = { title: 'Notification Center' }

// The Notification Center (FT-0227): the member's own history, read and unread, with links to what each is about. Signed-out
// requests are sent to sign in by proxy.ts; the data is read through the member's session by GET /api/notifications, whose first
// answer comes with the page.
export default function NotificationsPage() {
  return (
    <PageAnswers reads={[{ url: firstFeedUrl(), handler: readNotifications }]}>
      <NotificationCenter />
    </PageAnswers>
  )
}
