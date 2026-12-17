# Notifications (FT-0226, FT-0227, FT-0295)

One place decides whether, when and how a member is told something. Features never talk to a channel: they hand the engine a
**notification request**; the engine creates the history entry (the Notification Center), plans the push to the member's
devices, holds it for quiet hours, and records what happened.

```
producers ──► engine ──► in-app history (public.notifications)        read by the Notification Center
(consumers)     │
                └──────► push plan ──► delivery ledger ──► Web Push adapter ──► the member's devices
                          (per device)   (notification_deliveries)   (push.server.ts)
   scheduled job (/api/cron/notifications) runs: show changes → reminders → plan → send → retention
```

Principle (owner): Show Tracker is a utility, not an engagement platform. A category is pushed by default only when it is about
a show the member said they are going to and they can act on it. Everything else defaults to the Notification Center only.

## Files

| File | Role |
| --- | --- |
| `categories.ts` | The registry: ids, member-facing text, per-channel defaults, `active` or `reserved` |
| `request.ts` | `NotificationRequest`, `checkRequest`, `dedupKey` — the one producer contract |
| `engine.ts` | `produce`, `planDeliveries`, `sendDue`, `messageFor`, `PushSender` |
| `job.ts` | `runNotificationJob`: the scheduled orchestration on the job ledger |
| `store.ts` | `NotificationStore`: what the engine needs from storage (in-memory in tests) |
| `supabase-store.server.ts` | The store over the service-role client (job only) |
| `push.server.ts`, `push-endpoint.ts` | The Web Push adapter (the only code that calls a push service) and its endpoint allowlist |
| `timing.ts`, `preferences.ts`, `templates.ts` | Quiet hours and reminder times, effective choices, the words (shared by Center and push) |
| `consumers/` | Show changes, show reminders, achievements: the real producers |
| `self-test.ts` | A member's own "send me a test" |
| `push-client.ts`, `push-support.ts` | The browser's side: subscribe, forget this device, and the per-platform explanation |

## Producer contract

A producer decides that something notification-worthy happened for specific members and builds one `NotificationRequest` per
member (verified member ids, never client input):

| Field | Rule |
| --- | --- |
| `userId` | The recipient. Only active members receive anything (frozen and merged accounts are dropped by the store) |
| `category` | A registry id, or `system` (the member's own test only) |
| `kind` | `<area>.<event>`, lower case (`show.changed`) |
| `title`, `body?` | What it says. Written once, shown identically in the Center and the push. Never anything private (see below). Title ≤ 120, body ≤ 300 |
| `url` | A path inside the app (`/shows/<id>`). Never an address elsewhere; the database and the service worker both refuse one |
| `reason` | Why this member got it ("You are going to this show."). Shown on the notification. ≤ 200 |
| `dedupKey` | Identical every time the same event is reported, so reporting twice creates one notification. Unique per member. ≤ 200; use `dedupKey(...parts)` |
| `topic?` | The subject (`show:<uuid>`), so obsolete notifications about it can be withdrawn together (`store.withdrawScheduled`) |
| `visibleAt?` | Default now. A future time schedules it: it exists but is invisible to the member and to push until then |
| `urgent?` | Time-critical: its push ignores quiet hours and is held by the push service for an hour at most |

```ts
import { produce } from '@/lib/notifications/engine'
const summary = await produce(store, requests)   // { created, invalid, off, notMember, duplicates }
```

`produce` applies the member's own choice for the category: both channels off means nothing is created at all; in-app off with
push on keeps a silent record (never listed, used to plan and de-duplicate the push). A malformed request is a producer bug: it
is counted as `invalid`, logged with its kind (never its text) and never delivered.

**Run inside the job, or under the member's own session.** A producer that has no member session (a scheduled consumer) is a
step of `runNotificationJob` using the store. A producer that runs in the member's own request (achievements) may insert only
that member's own row, and only for the category and kind their insert policy allows (`achievements`, `achievement.unlocked`).
Do not add another member-session producer without a reviewed policy change.

### Privacy rules for text

A notification names a show by title, date, time and venue (information every member already sees) and nothing else: no
expenses, tickets, notes, other members' names, or anything a member entered only for themselves. Members may also hide even the
show from the lock screen (`lock_screen_details`): the push then says only "Show Tracker" and a generic line for the category
(`pushText`), and the link still opens the right page.

### Deduplication keys in use

| Producer | Key |
| --- | --- |
| Show change | `show-changed:<show>:<hash of the resulting start, venue and city>` |
| Show reminder | `show-reminder:<show>:<start instant in ms>` (not the timing: a member who changes the timing is reminded once) |
| Achievement | `achievement:<award id>` |
| Member's own test | `system-test:<30-second bucket>` (also the rate limit) |

## Consumers in this repository

* **Show changes** (`consumers/show-changes.ts`). A trigger (`private.record_show_change`) writes an outbox event in the edit's
  own transaction when the start, venue or city of a show that has not started changes. The job waits 10 minutes (so quick
  successive edits become one notice), compares the earliest previous values with the show as it is now (an edit that was undone
  says nothing), and tells members who answered Going or Maybe, except the editors. A show starting within 6 hours is `urgent`.
  It withdraws the scheduled reminders for that show; the reminder step recreates them from the new start.
* **Show reminders** (`consumers/show-reminders.ts`). For members who are Going to a show within 72 hours, creates the reminder
  once the due time (evening before 6 PM, or morning of 9 AM / two hours before, in the member's zone, or none) is within
  36 hours; it is invisible until due. A member who said Going after the due time is not reminded of what they just decided.
* **Achievements** (`consumers/achievements.ts`). Keeps a record in the Notification Center when the unlock toast fires
  (`claim_badge_notifications` still delivers the toast once; unchanged).

## Contracts for consumers to come

These categories are registered as `reserved`: a producer may use them, members do not see a switch until a producer exists, and
none is built here. Each consumer is one file in `consumers/` that returns `NotificationRequest`s from the job's store, plus
the registry entry flipped to `active`.

| Consumer | Category | Needs first | Contract |
| --- | --- | --- | --- |
| Post-show attendance review (FT-0074) | `attendance_review` | The show lifecycle (FT-0293: "a show has ended") and the review prompt page | One request per member who was Going, when the show ends (`visibleAt` = end + a few hours, morning default). `url` = the review page. `dedupKey` = `attendance-review:<show>`. `topic` = `show:<id>`. Not urgent. Push off by default. Cancel with `withdrawScheduled` when the member already reviewed |
| Festival stage-change reminders (FT-0174) | `festival_schedule` | Planned sets (Task 2 `companion_set_picks`) plus a change signal on `show_schedule_items` | Add an outbox trigger on `show_schedule_items` like `record_show_change`; the consumer notifies members who picked the set. `urgent` when the set starts within 6 hours. `dedupKey` = `festival-set:<item>:<hash of start, end, stage>`; `topic` = `show:<id>`. Never duplicate the day-of companion screen |
| Show changes and cancellations (FT-0293) | `show_changes` | The lifecycle status (cancelled / postponed) | Extend `private.record_show_change` to fire on the status column and `processShowChanges` to word it ("… was cancelled"). A cancellation is always `urgent`. The existing dedup key already names the resulting state, so no change to producers is needed |
| Artist bucket-list alerts (FT-0140) | `bucket_list` | The bucket list table | When a show's lineup is saved with an artist on a member's list, one request per member. `dedupKey` = `bucket:<artist>:<show>`; `url` = the show. Push off by default. Use an outbox trigger on `show_lineup` so it stays out of the editing request |
| Presale alerts | not in-app | — | The Discord presale bot owns presale reminders. An in-app presale notification would duplicate it; if wanted later it is one more consumer reading the same presale table |

Task 6 (and any other V2.1 task) integrates through these same interfaces: add a file under `consumers/`, call `produce` with
requests, add a registry entry and (if it needs a change signal) an outbox trigger. Do not call `web-push`, `showNotification`
or the Discord senders directly.

## Delivery

* **In-app** is the notification row itself: visible once `visible_at` has passed, never cancelled, `in_app`. A member reads,
  marks, dismisses (kept under "Dismissed" until retention) and deletes only their own. 90 days of history.
* **Web Push** is planned per device from the member's choice at plan time, held until quiet hours end (default 22:00–08:00 in the
  member's zone) unless urgent, then leased and sent; outcomes are recorded as codes only (no content, no push-service text).
  A delivery is not sent if the member has since read, dismissed or lost the notification, or if it is more than a day late.
  A push service answering 404/410 removes the device; 401/403 (our credentials) is a retry, never the device's fault; at most 3
  attempts; a device failing 5 times is dropped. A shared browser moves to the signed-in member on registration and the device is
  forgotten on sign out.
* **Not here (by decision):** Discord, Pushover and email adapters. Discord bots, presale reminders and invitation email keep
  their own working senders and are neither replaced nor called by this engine. The engine's channel boundary is the
  `PushSender` interface; a future adapter implements the same shape for a new `channel` value (the table and the ledger name the
  channel already).

### iOS and installed web apps

Push on iPhone and iPad works only in the web app added to the Home Screen (iOS/iPadOS 16.4 or later), never in a Safari tab, and
the permission prompt must come from a tap. Settings says exactly this when it detects iOS outside the installed app, and never
asks for permission on its own. There are no silent pushes anywhere: every push shows a notification, which is why the service
worker shows a generic one for any message it cannot read. Focus modes and Low Power Mode can still delay or silence a push; the
member's "send a test" is the way to check a device. Android and desktop browsers allow push in the browser.

### Service worker isolation

`public/sw.js` still caches only the brand icons and immutable public assets. The push and notification-click handlers never
read or write the cache, never call `fetch`, and use no storage; they show the text in the push and open a same-origin path.
Neither handler is installed on `localhost` (the development "retire" worker). `tests/notifications/service-worker-push.test.mjs`
and `tests/infrastructure/service-worker.test.mjs` pin both.

## Operating it

* **Scheduler** (not activated here): a Supabase `pg_cron` + `pg_net` job every 5 minutes calling
  `POST /api/cron/notifications` with `Authorization: Bearer <CRON_SECRET>`. Vercel Hobby cron is daily, so it cannot do this.
  Without a scheduler nothing is delivered, and nothing is lost: notifications are created on the next run.
* **Push keys** (not set here): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` per environment (`env.example`). With
  none set, push is off, Settings says so, and the Notification Center works. Never set in Demo Mode.
* **Cost:** zero recurring — `web-push` is a library; push services are free; one small cron request per five minutes.
* **Retention:** history 90 days, delivery ledger and job runs 30 days, handled outbox events 7 days.
* **Job ledger** (`public.job_runs`, FT-0295): one live run per job (a lease), counts-only summary, administrator-readable
  through `admin_notification_summary()`. Any future scheduled job uses `start_job_run` / `finish_job_run` the same way.
