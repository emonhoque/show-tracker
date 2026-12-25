import { messageFor, type PushSender } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { TEST_CONTENT } from '@/lib/notifications/templates'

/*
 * The member's own test: "send me a notification". It exists so a member can check that a device works (iOS in particular:
 * the installed web app, permission, and the Focus modes that silence it) without waiting for a real event. It is the one
 * place a push is sent outside the scheduled job, and it can reach nobody but the member who asked: it takes their id from
 * the verified session, writes one history entry (so it is also in the Notification Center), and pushes only to that
 * member's own devices. Once every 30 seconds.
 */

export type SelfTestResult =
  | { status: 'rate_limited' }
  | { status: 'no_devices' }
  | { status: 'sent'; devices: number; delivered: number; removed: number; failed: number }

export async function sendSelfTest(store: NotificationStore, sender: PushSender, userId: string, now: Date = new Date()): Promise<SelfTestResult> {
  const bucket = Math.floor(now.getTime() / 30_000)
  const created = await store.insertNotifications([{
    user_id: userId, category: 'system', kind: TEST_CONTENT.kind, title: TEST_CONTENT.title, body: TEST_CONTENT.body, url: TEST_CONTENT.url,
    reason: TEST_CONTENT.reason, topic: null, dedup_key: `system-test:${bucket}`, in_app: true, urgent: false,
    visible_at: now.toISOString(), planned_at: now.toISOString(),
  }])
  if (!created) return { status: 'rate_limited' }

  const members = await store.members([userId])
  const details = members.get(userId)?.settings.lockScreenDetails ?? true
  const devices = await store.ownDevices(userId)
  if (!devices.length) return { status: 'no_devices' }

  const result = { devices: devices.length, delivered: 0, removed: 0, failed: 0 }
  const gone: string[] = []
  for (const device of devices) {
    const message = messageFor({
      delivery_id: 'self-test', attempts: 1, user_id: userId, lock_screen_details: details, subscription: device,
      notification: { id: 'self-test', category: 'system', kind: TEST_CONTENT.kind, title: TEST_CONTENT.title, body: TEST_CONTENT.body, url: TEST_CONTENT.url, dedup_key: `system-test:${bucket}`, urgent: false },
    })
    const outcome = await sender.send(device, message).catch(() => ({ status: 'retry' as const, code: 'sender_error' }))
    if (outcome.status === 'sent') result.delivered += 1
    else if (outcome.status === 'gone') { gone.push(device.id); result.removed += 1 }
    else result.failed += 1
    // The kind of failure only: a device's address is a secret of that device (DR-492).
    if (outcome.status !== 'sent') console.warn('Test notification not delivered:', outcome.status, 'code' in outcome ? outcome.code : '')
  }
  await store.removeDevices(gone)
  return { status: 'sent', ...result }
}
