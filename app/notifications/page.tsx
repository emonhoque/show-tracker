import type { Metadata } from 'next'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import '../shows/shows.css'
import '@/components/notifications/notifications.css'

export const metadata: Metadata = { title: 'Notification Center' }

// The Notification Center (FT-0227): the member's own history, read and unread, with links to what each is about. Signed-out
// requests are sent to sign in by proxy.ts; the data is read through the member's session by GET /api/notifications.
export default function NotificationsPage() {
  return <NotificationCenter />
}
