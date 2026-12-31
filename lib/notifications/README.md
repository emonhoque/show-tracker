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
| `urgent?` | Time-critical. It changes **one thing**: its push is not held for quiet hours and the push service keeps it for an hour at most instead of six. It never overrides push consent (a device must be registered), the member's choice for the category (push off means no push, urgent or not), or in-app visibility (history is never held for quiet hours, urgent or not) |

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
| Show change | `show-changed:<show>:<hash of the resulting start, venue and city>`, and the event's id when the show was in another state since |
| Show reminder | `show-reminder:<show>:<start instant in ms>` (not the timing: a member who changes the timing is reminded once) |
| Achievement | `achievement:<award id>` |
| New shows | `new-shows:<member>:<when they were announced>` (one per announcement, however many shows) |
| Correction | `correction:<request id>` (written by the database when the request is answered) |
| Presales | `presale:<presale id>:<start ms>` (a presale moved to another time is a new reminder) |
| Member's own test | `system-test:<30-second bucket>` (also the rate limit) |

## Consumers in this repository

* **Show changes** (`consumers/show-changes.ts`). A trigger (`private.record_show_change`) writes an outbox event in the edit's
  own transaction when the start, venue or city of a show that has not started changes, or when a show is postponed, cancelled or
  put back (FT-0293, `shows.lifecycle_status`). The job waits 10 minutes (so quick
  successive edits become one notice), compares the earliest previous values with the show as it is now (an edit that was undone
  says nothing), and tells members who answered Going or Maybe, except the editors. A show starting within 6 hours is `urgent`, and so is the
  cancellation of a show still to come; nothing is urgent once the planned date has passed. Another day keeps the answers and asks to confirm
  them on the show's page, once per change. The key names the status and when it changed, for shows whose status ever did. A status recorded for
  a show in the past is a correction and says nothing. One exception: a show that was postponed before its date and is cancelled after it, for
  which members still wait, is told as an ordinary notice.
  It withdraws the scheduled reminders for that show; the reminder step of the same run creates them from the new start, or lets them
  stand again when the start is the same, also after a show was cancelled or postponed and takes place after all. Each show is closed on its
  own, so one that fails does not hold back the others. An event older than
  three days is handled without a notice, so a scheduler that was off for a while announces nothing stale on its first run.
* **Show reminders** (`consumers/show-reminders.ts`). For members who are Going to a show within 72 hours, creates the reminder
  once the due time (morning of 9 AM / two hours before, the default; or evening before 6 PM; in the member's zone, or none) is within
  36 hours; it is invisible until due. A member who said Going after the due time is not reminded of what they just decided.
  Every run compares the reminders not delivered yet with the shows, the answers and the settings as they are now: one that is no longer
  true is withdrawn, one that is true again stands again with the show's present text. A delivered reminder never changes.
* **New shows** (`consumers/new-shows.ts`, FT-0403). `public.notification_new_shows` decides what is due and for whom: an upcoming show, added
  after the feature, is due when it is 2 minutes old. A show added up to 30 minutes after an announcement follows it: those are due together
  when nobody added another one for 15 minutes, or after two hours. Everything due together is one notification, so an import is one. Left out: who added it, who answered it, and who was just told by their bucket list. The database returns an
  announcement for 15 minutes, so a run that stopped is repaired; the key keeps it single.
* **Achievements** (`consumers/achievements.ts`). Keeps a record in the Notification Center when the unlock toast fires
  (`claim_badge_notifications` still delivers the toast once; unchanged).
* **Corrections** (V2.3.6, FT-0408). `public.answer_correction` writes the notification itself, in the step that answers the request, so that an
  answer and its message are one. It keeps to this contract: the registered category, the member's own choice, one key for each request. It is the
  only notification written outside the engine, and it is never pushed: the category is `centerOnly`, and the engine treats its push as off.

## What is implemented, what is reserved

| Category | Status | Producer | In-app / push by default |
| --- | --- | --- | --- |
| `show_changes` | **implemented** | show changes consumer | on / on |
| `show_reminders` | **implemented** | show reminders consumer | on / on |
| `achievements` | **implemented** | achievements consumer (member session) | on / **off** |
| `system` | implemented, not a member category | the member's own test | on / on, to the member who asked |
| `attendance_review` | **implemented** | attendance review consumer (`consumers/attendance-review.ts`) | on / **off** |
| `festival_schedule` | **implemented** | festival stage-change consumer (`consumers/festival-stage-changes.ts`) | on / on |
| `bucket_list` | **implemented** | bucket list consumer (`consumers/bucket-list.ts`) | on / **off**, and only for an entry whose alerts are on |
| `new_shows` | **implemented** | new shows consumer (`consumers/new-shows.ts`) | on / **off** |
| `corrections` | **implemented** | the database, when a correction is answered (`public.answer_correction`) | on / never |
| `presales` | **implemented** | presale consumer (`consumers/presales.ts`); the Discord presale bot is a separate channel | on / **off** |

A reserved category is in the registry so a producer can be added without touching the engine, but members see no switch for it and
`produce` ignores it until its registry entry is flipped to `active`. `attendance_review` was the first reserved category to get its producer (V2.1 Task 6); the other reserved ones below are not built in this repository.

## Contracts for consumers to come

These categories are registered as `reserved`: members do not see a switch until a producer exists, and none is built here. Each consumer is one file in `consumers/` that returns `NotificationRequest`s from the job's store, plus
the registry entry flipped to `active`.

| Consumer | Category | Needs first | Contract |
| --- | --- | --- | --- |
| ~~Post-show attendance review (FT-0074)~~ | `attendance_review` | **Built (V2.1 Task 6)**, see the section below | — |
| ~~Festival stage-change reminders (FT-0174)~~ | `festival_schedule` | **Built (V2.2 WS-F, MIG-091)**, see the section below | — |
| ~~Show changes and cancellations (FT-0293)~~ | `show_changes` | **Built (V2.3.4, MIG-152)**: part of `consumers/show-changes.ts` | — |
| ~~Artist bucket-list alerts (FT-0140)~~ | `bucket_list` | **Built (V2.2 WS-G)**: `consumers/bucket-list.ts` reads the upcoming shows of listed artists in the scheduled job, with no outbox trigger | — |
| ~~Presale reminders (FT-0314)~~ | `presales` | **Built (V2.3.8, DEC-1053)**, see the section below | — |

**Presale reminders (FT-0314, V2.3.8, built).** `consumers/presales.ts` is one consumer and the `presales` step in `job.ts`:

* **Who.** The service-role read `notification_presale_candidates(from, to)` returns active members who answered Going or Maybe and have no secured ticket. Cancelled presales, recycled shows and cancelled shows are left out; a postponed show can still go on sale.
* **When.** At the first run within 15 minutes (and one more) of the start. Nothing is created ahead, so a presale that was cancelled or moved, a ticket that was secured and an answer that was changed need no withdrawal. After the start nothing is sent.
* **What.** Category `presales`, kind `presale.reminder`, `url` `/shows/<id>#presales` (which opens the section), `topic` `show:<id>`, `urgent`: it does not wait for quiet hours, and push is off until the member chooses it. The text never holds the code or the link.
* **Discord.** The presale bot keeps its own ledger (`presale_deliveries`). Neither channel reads the other.

**Festival stage-change reminders (FT-0174, V2.2 WS-F, built).** `consumers/festival-stage-changes.ts` is one consumer and the `festival` step in `job.ts`, with no outbox trigger and no new schedule:

* **Who and when.** The service-role read `notification_festival_candidates(from, to)` (MIG-091) returns planned sets (`companion_set_picks`, never attendance) that start in the next 90 minutes on a **different stage** than the member's previous planned set the same day; sets without a stage, and consecutive sets on one stage, give nothing. Recycled shows and inactive accounts are excluded. The member is reminded `notification_settings.festival_lead_minutes` before the set (5 to 60, default 15, set in Settings, Notifications).
* **What.** Category `festival_schedule`, kind `festival.stage_change`, `url` `/shows/<id>/day`, `topic` `show:<id>`, `urgent`, `dedupKey` `festival-set:<item>:<start ms>:<stage>` (a moved set gets a new reminder, see the next point). A reminder whose due time is more than six minutes past is not created (the member planned the set late), unless a reminder for the same set already stood or was sent and the set has moved since. Text names the set, stage and start only.
* **Changes after it was created (DR-449).** Every run compares the reminders whose push was not decided yet (`planned_at` null) with
  the timetable, the plans and the settings as they are now. A set that moved, changed stage or was removed, a set no longer
  planned, a previous set that changed so that there is no walk any more, a category switched off and a set that already began
  withdraw the reminder (`cancelled_at`). A changed lead time or text updates it in place while it is not visible yet, and a set
  that returns to its earlier time gives the withdrawn reminder back, because its key is the same. New ones are written before old
  ones are withdrawn, so a run that dies in between is repaired by the next. A delivered reminder is history and never changes. A
  change made between two runs is followed at the next run. If the candidate read is full (5,000 rows) nothing is withdrawn.
* **Defaults.** In-app on, push on; the member can switch either off, which also stops the reminder.
* **Footprint.** Two indexed reads per run (the candidates and the standing reminders), plus the usual member and insert calls only when a candidate exists. Nothing here needs a Vercel plan beyond Hobby.

**Post-show attendance review (FT-0074, V2.1 Task 6, built).** `consumers/attendance-review.ts` is one consumer and the `reviews`
step in `job.ts`, not a second subsystem. What it does:

* **Who.** Members whose own RSVP is Going on a show that has started and has no `attendance_reviews` row (read through the
  service-role function `notification_review_candidates`, a 14-day window, at most 5,000 rows). A festival edition (shows in one
  Festival group) is one prompt, keyed on its first day; the day rows come from `notification_review_shows` and
  `notification_series_days`. None of the three functions can be called by members or anon, and none exposes private planned sets.
* **When.** `lib/attendance-review/trigger.ts` (`reviewPrompts`, `isReviewDue`): the show is over at its end (or start plus 6
  hours when no end is set, the same window as `lib/show-lifecycle.ts`); the review is due at the next 10:00 New York time
  after that, stays open for 7 days, and then stops. FT-0293 (the show lifecycle) is not needed.
* **What.** Category `attendance_review`, kind `attendance.review`, `url` `/` (the Home review card), `topic` `show:<first show id>`,
  `dedupKey` `attendance-review:<show id, or the festival's first day>`, `visibleAt` the due time, not urgent. Eligibility is
  judged when the request is created, so there is nothing to withdraw: a member who answered, or who is no longer Going, is
  skipped on the next run.
* **Defaults.** In-app on, push off (a non-urgent engagement prompt). A member can turn push on in Settings; then the ordinary
  quiet-hours, history and delivery rules apply. The Home review card works whether or not any notification is delivered.
* **Footprint.** One more step adds a few requests to an idle run (10 in total, measured by `LR-145`; it fails above 14).
* **Account consolidation.** The review rows follow the rule in `operations/ACCOUNT-CONSOLIDATION.md`; notification devices and
  pending deliveries still never move.

**Shows in the recycling bin (V2.1 Task 7, FT-0304).** A recycled show is removed for every producer. The service-role read functions (`notification_show_audience`, `notification_reminder_candidates`, `notification_review_candidates`, `notification_review_shows`, `notification_series_days`) and the store's own show read leave it out, so no reminder, change notice or review request is created for it. Recycling withdraws what was scheduled for it but not yet visible (topic `show:<id>`, the same withdrawal as `withdrawScheduled`); notices a member already received stay in their history. Restoring a show deletes only those withdrawn, never-visible rows, so the next run can create them again under the same deduplication key. **Rule for every new producer:** a function or query that reads shows as the service role must exclude `recycled_at is not null` itself (row-level security does not apply to it); the database test `show-recycling-database.mjs` fails when a new definer function reads shows without it.

Any other consumer integrates through these same interfaces: add a file under `consumers/`, call `produce` with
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
* **Not here (by decision):** Discord, Pushover and email adapters. Discord bots (with their own presale reminder) and invitation email keep
  their own working senders and are neither replaced nor called by this engine. The engine's channel boundary is the
  `PushSender` interface; a future adapter implements the same shape for a new `channel` value (the table and the ledger name the
  channel already).

### Account lifecycle

| Event | What happens to notification data |
| --- | --- |
| **Sign out** | The browser removes its own device first (`forgetThisDevice`, then `signOut`). A shared browser can never push to the previous member. A device the browser could not remove stays until the push service answers gone or five failures drop it, and registering the same endpoint under another account moves it |
| **Change of choices** | The planner reads the member's choice when it plans. The sender checks again when it claims: a push that was held for quiet hours is cancelled if the member has since turned push off for its category, or read or dismissed the notification |
| **Freezing** (banned account) | `private.account_is_active` excludes the account from every audience query, so nothing new is created, and `claim_notification_deliveries` cancels whatever was already planned. Thawing resumes from then, not from the past |
| **Consolidation** | The retired duplicate's devices, its choices and its waiting reminders are deleted or withdrawn in the same transaction. Nothing is moved: a device registered by the duplicate may be someone else's, and what waited was written for that account. The kept account's choices, devices and history stand untouched. The duplicate's already-received history stays with the retired account, is not merged and is never read |
| **Removal** | The profile delete cascades to every notification table at once (history, choices, settings, devices, deliveries); the job ledger and the outbox hold no member |
| **A device that fails** | 404/410 delete it; 401/403 are our credentials and never the device's; five failures drop it |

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

### What each switch stops (the exact boundaries)

| Switch | Stops | Does **not** stop |
| --- | --- | --- |
| **No scheduler** (the default: nothing is installed) | Show-change and reminder notifications are not created, nothing is planned or sent, retention does not run | Achievement entries in the member's own history (written synchronously under their session); the outbox trigger recording show edits (a few small rows); reading, marking and dismissing history; saving choices; and, **if VAPID is set**, a member's own "send me a test" push (it sends synchronously) |
| **No VAPID keys** (the default: none set) | Registering a device, the test push, planning and sending push. The job still creates and plans in-app notifications and marks them planned, so turning push on later never replays old ones | Everything in-app |
| **Demo Mode** | Everything: the routes answer empty or refuse, the cron route is closed, `VAPID_*` are forbidden variables | — |
| **A member's choice** | Their in-app and push for one category | Other members |

There is no global in-app kill switch by design: the only synchronous in-app producer is the member's own achievement record,
which can be turned off per member and never pushes unless that member also chose push for achievements and a scheduler and VAPID
keys exist.

### Activation (separate authorization; not part of V2.1 Task 5)

1. Hosted development first: set `VAPID_*` for **Preview** (own keys; a device is bound to the public key it subscribed with).
2. Create the scheduled call, hosted development first: `pg_cron` + `pg_net`, every 5 minutes, `POST /api/cron/notifications` with
   `Authorization: Bearer <CRON_SECRET>` (the secret read from the project's vault, never typed into SQL history).
3. Check with synthetic members: the job's `job_runs` row, one test push to an owner device, quiet hours, a show change.
4. Owner device checks: iPhone installed Home Screen app, desktop Chrome and Firefox, Android.
5. Production: backup, apply the migration (it is applied to hosted development only), set production `VAPID_*`, create the
   production scheduler. Each step needs its own authorization.

### Rollback

Stop the scheduler (`cron.unschedule`), unset the `VAPID_*` variables, redeploy. Members keep history and choices; nothing is lost.
To remove devices: `delete from public.push_subscriptions` (owner, SQL). To stop recording show edits:
`alter table public.shows disable trigger shows_record_change`. The tables stay (a roll-forward migration, not a down migration,
would retire them).

### Cost and footprint

* **Idle run** (nothing due): 10 requests to the project's API, about 90 ms of database round trips on the local stack, no
  push-service call, one `job_runs` row. Measured by `LR-145` (the test fails above 14 requests or 5 s).
* **Per day:** about 288 runs; **per 30 days:** about 8,640, which is about 86,000 database API requests when idle, and 8,640
  function invocations. A busy run is bounded: 50 outbox events, 200 notifications planned, deliveries claimed 20 at a time with 5 sent concurrently, and the run
  stops itself after about 40 seconds; a lease prevents overlap.
* **Indexes** back every query of the run (`notification_events_due`, `notifications_unplanned`, `notification_deliveries_due`,
  `job_runs_one_running`, `notifications_created` for retention). Retention runs four times a day, not every run.
* **Recurring cost:** zero. `web-push` is a library, push services are free, the scheduler is the V2 project's own `pg_cron`.
  The owner's Vercel Hobby usage should be looked at in the dashboard before activation: this document cannot see it.
* **Retention:** history 90 days, delivery ledger and job runs 30 days, handled outbox events 7 days, unhandled 30.
* **Job ledger** (`public.job_runs`, FT-0295): one live run per job (a lease), counts-only summary, administrator-readable
  through `admin_notification_summary()` (no screen uses it yet). Any future scheduled job uses `start_job_run` / `finish_job_run`
  the same way; the Apple Music cron has not been moved onto it.
