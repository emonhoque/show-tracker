// An in-memory NotificationStore (lib/notifications/store.ts) for the notification tests: the engine, the consumers and the job
// run against it exactly as they run against the Supabase store, without a database. It follows the same rules as the SQL
// (a repeated dedup key is skipped, a delivery is leased before it is sent, a hidden or withdrawn notification is not planned)
// and exposes its tables so a test can assert what was recorded. Synthetic data only. Import the TypeScript loader first.
// Imported at evaluation time, not linked statically: the importing test registers the TypeScript loader first.
const { effectiveChoices, effectiveSettings } = await import('../../../lib/notifications/preferences.ts')

export const synthetic = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/**
 * @param {object} [seed]
 * @param {Record<string, { choices?: Array<{ category: string, in_app: boolean, push: boolean }>, settings?: object }>} [seed.members] active members by id
 * @param {Record<string, string[]>} [seed.devices] device ids by member
 * @param {Record<string, { title: string, date_time: string, venue: string, city: string }>} [seed.shows] by id
 * @param {Record<string, Array<{ user_id: string, status: 'going' | 'maybe' }>>} [seed.audience] by show id
 * @param {Array<{ show: object, user_id: string, rsvp_updated_at: string | null }>} [seed.candidates]
 * @param {Array<{ show_id: string, user_id: string }>} [seed.reviewCandidates] Going members of started shows without a review answer
 * @param {Array<{ show_id: string, title: string, date_time: string, venue: string, city: string, festival_id: string | null, schedule: object[] }>} [seed.reviewShows]
 * @param {Array<{ id: number, kind: string, subject_id: string | null, actor_id: string | null, payload: object, created_at?: string }>} [seed.events]
 */
export function memoryStore(seed = {}) {
  const state = {
    members: new Map(Object.entries(seed.members ?? {})),
    devices: new Map(Object.entries(seed.devices ?? {}).map(([user, ids]) => [user, [...ids]])),
    shows: new Map(Object.entries(seed.shows ?? {})),
    audience: seed.audience ?? {},
    candidates: seed.candidates ?? [],
    reviewCandidates: seed.reviewCandidates ?? [],
    reviewShows: seed.reviewShows ?? [],
    festivalCandidates: seed.festivalCandidates ?? [],
    bucketListCandidates: seed.bucketListCandidates ?? [],
    newShows: seed.newShows ?? [],
    presaleCandidates: seed.presaleCandidates ?? [],
    events: (seed.events ?? []).map((event) => ({ created_at: '2027-07-09T14:59:00.000Z', ...event, done: false })),
    notifications: [],
    deliveries: [],
    runs: [],
    maintenanceRuns: 0,
    removedDevices: [],
    calls: [],
  }
  let counter = 0
  const id = (prefix) => `${prefix}-${String(++counter).padStart(4, '0')}`

  const store = {
    state,
    async members(userIds) {
      const result = new Map()
      for (const userId of userIds) {
        const own = state.members.get(userId)
        if (own) result.set(userId, { choices: effectiveChoices(own.choices ?? []), settings: effectiveSettings(own.settings ? { quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'evening_before', lock_screen_details: true, ...own.settings } : null) })
      }
      return result
    },
    async insertNotifications(rows) {
      let created = 0
      for (const row of rows) {
        if (state.notifications.some((n) => n.user_id === row.user_id && n.dedup_key === row.dedup_key)) continue
        state.notifications.push({ id: id('n'), created_at: new Date(state.clock ?? row.visible_at).toISOString(), read_at: null, dismissed_at: null, cancelled_at: null, planned_at: row.planned_at ?? null, ...row })
        created += 1
      }
      return created
    },
    async withdrawScheduled(topic, kinds, now) {
      let count = 0
      for (const n of state.notifications) {
        if (n.topic === topic && kinds.includes(n.kind) && !n.cancelled_at && new Date(n.visible_at) > now) { n.cancelled_at = now.toISOString(); count += 1 }
      }
      return count
    },
    async scheduledReminders(kind, since) {
      return state.notifications.filter((n) => n.kind === kind && ((!n.planned_at && !n.cancelled_at) || new Date(n.created_at) >= since)).map((n) => ({ ...n }))
    },
    async withdrawReminders(ids, now) {
      const rows = state.notifications.filter((n) => ids.includes(n.id) && !n.planned_at && !n.cancelled_at)
      for (const n of rows) n.cancelled_at = now.toISOString()
      return rows.length
    },
    async rescheduleReminder(reminderId, to) {
      const row = state.notifications.find((n) => n.id === reminderId && !n.planned_at)
      if (row) Object.assign(row, to, { cancelled_at: null })
      return Boolean(row)
    },
    async latestKey(topic, kind) {
      return state.notifications.filter((n) => n.topic === topic && n.kind === kind).at(-1)?.dedup_key ?? null
    },
    async unplanned(now, limit) {
      return state.notifications.filter((n) => !n.planned_at && !n.cancelled_at && new Date(n.visible_at) <= now).slice(0, limit)
    },
    async devices(userIds) {
      return new Map(userIds.filter((user) => state.devices.has(user)).map((user) => [user, [...state.devices.get(user)]]))
    },
    async planned(deliveries, notificationIds, now) {
      for (const d of deliveries) state.deliveries.push({ id: id('d'), status: 'pending', attempts: 0, error_code: null, ...d })
      for (const n of state.notifications) if (notificationIds.includes(n.id)) n.planned_at = now.toISOString()
      return deliveries.length
    },
    async ownDevices(userId) {
      return (state.devices.get(userId) ?? []).map((deviceId) => ({ id: deviceId, endpoint: `https://fcm.googleapis.com/fcm/send/${deviceId}`, p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) }))
    },
    async removeDevices(ids) {
      state.removedDevices.push(...ids)
      for (const [user, list] of state.devices) state.devices.set(user, list.filter((deviceId) => !ids.includes(deviceId)))
    },
    async claimDeliveries(limit) {
      const now = Date.now()
      const due = state.deliveries.filter((d) => d.status === 'pending' && new Date(d.scheduled_for).getTime() <= now).slice(0, limit)
      return due.map((d) => {
        d.status = 'sending'
        d.attempts += 1
        const n = state.notifications.find((x) => x.id === d.notification_id)
        const member = state.members.get(d.user_id)
        return {
          delivery_id: d.id, attempts: d.attempts, user_id: d.user_id,
          notification: { id: n.id, category: n.category, kind: n.kind, title: n.title, body: n.body, url: n.url, dedup_key: n.dedup_key, urgent: n.urgent },
          subscription: { id: d.subscription_id, endpoint: `https://fcm.googleapis.com/fcm/send/${d.subscription_id}`, p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
          lock_screen_details: member?.settings?.lock_screen_details !== false,
        }
      })
    },
    async completeDelivery(deliveryId, outcome, code, retryAfterSeconds) {
      const d = state.deliveries.find((x) => x.id === deliveryId)
      state.calls.push(['completeDelivery', outcome, code, retryAfterSeconds])
      if (outcome === 'sent') d.status = 'sent'
      else if (outcome === 'retry') { d.status = 'pending'; d.error_code = code ?? null; d.scheduled_for = new Date(Date.now() + (retryAfterSeconds ?? 60) * 1000).toISOString() }
      else { d.status = 'failed'; d.error_code = outcome === 'gone' ? 'subscription_gone' : (code ?? 'error') }
    },
    async readEvents(limit) { return state.events.filter((e) => !e.done).slice(0, limit) },
    async completeEvents(ids) { for (const e of state.events) if (ids.includes(e.id)) e.done = true },
    async shows(ids) { return new Map(ids.filter((showId) => state.shows.has(showId)).map((showId) => [showId, state.shows.get(showId)])) },
    async showAudience(showId) { return state.audience[showId] ?? [] },
    async reminderCandidates() { return state.candidates },
    async reviewCandidates() { state.calls.push(['reviewCandidates']); return state.reviewCandidates },
    // A list as it is, or a function of the window for a test whose timetable changes between runs.
    async festivalCandidates(from, to) { state.calls.push(['festivalCandidates']); return typeof state.festivalCandidates === 'function' ? state.festivalCandidates(from, to) : state.festivalCandidates },
    async bucketListCandidates() { state.calls.push(['bucketListCandidates']); return state.bucketListCandidates },
    // As the database: only the presales that start inside the window.
    async presaleCandidates(from, to) { state.calls.push(['presaleCandidates']); return state.presaleCandidates.filter((c) => new Date(c.starts_at) > from && new Date(c.starts_at) <= to) },
    async newShows() { state.calls.push(['newShows']); return state.newShows },
    async reviewShows() { state.calls.push(['reviewShows']); return state.reviewShows },
    async startRun(job) {
      if (state.runs.some((run) => run.job === job && run.status === 'running')) return null
      const run = { id: id('run'), job, status: 'running', summary: null }
      state.runs.push(run)
      return run.id
    },
    async finishRun(runId, status, summary, errorCode) { Object.assign(state.runs.find((run) => run.id === runId), { status, summary, errorCode }) },
    async maintenance() { state.maintenanceRuns += 1; return { notifications: 0 } },
  }
  return store
}

/** A PushSender that records what it was asked to send and answers from `answer(target, message)` (default: sent). */
export function fakeSender(answer = () => ({ status: 'sent' })) {
  const sent = []
  return { sent, async send(target, message) { sent.push({ target, message }); return answer(target, message) } }
}
