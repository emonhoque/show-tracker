# Administrator alerts

Operational problems, told to the one person who runs Show Tracker, even while the app is closed. Not member notifications: those stay with
[lib/notifications](../notifications/README.md), and neither knows the other. How this fits with outside monitors is in [lib/monitoring](../monitoring/README.md).

**State: prepared, off.** Without the two keys nothing is recorded or sent, and with them nothing until a full administrator turns the channel on, then each category for itself. Six are
reported (`active`); usage limits and data checks are `reserved`: whether to connect them is not decided. The switches are in the Alerts tab of Integrations & Jobs.

```
a feature or job ──► index.server.ts ──► alerts.ts ──► the database: is a message due? (MIG-190)
 reportAdminAlert     the parts put       checks the          │ yes, one attempt claimed
 adminAlertOver       together            report              ▼
                                                        message.ts: the words ──► pushover.server.ts
```

| File | Role |
| --- | --- |
| `categories.ts` | The one list: switch, default, severity, rule, subjects, facts, words |
| `define.ts` | The types behind it |
| `alerts.ts` | What happens with a report. Never throws |
| `message.ts` | Title, text, severity and link of one alert, and the shape of a channel |
| `config.server.ts` | The keys, and whether this deployment may send |
| `pushover.server.ts` | The only code that calls Pushover |
| `supabase-store.server.ts` | The three database functions |
| `settings.ts` | What Administration may show |
| `services.server.ts` | How an outside service answered: what counts as a failure, and how often it is worth a report |
| `index.server.ts` | What a feature imports |

## Who reports what

| Category | Reported by | When |
| --- | --- | --- |
| `scheduled_jobs` | `cronRoute` | After every run of a scheduled job |
| `integrations` | The code that talks to the service, with `serviceAnswered` | After every answer, thinned out to one in five minutes while it works and one a minute while it fails |
| `operations` | The notification job (`maintenanceEnded` in lib/monitoring) | After each of its steps that look after the application: clean-up of old records, files of deleted links, usage counting, and the deletion of accounts (also when one account could not be deleted, or the two stores of its records differ) |
| `administrator_access` | The route that saves permissions, and the removal of a member | When permissions changed, or a full administrator was removed. A change made in the database itself is only in the Audit Log |
| `correction_requests` | The route that takes one | After it is saved, with its kind and nothing it says |

An answer counts as the service's only where it is: a missing artist, an address Resend does not take, a device that is gone, a question we asked wrongly and a request we gave up ourselves say nothing
or "it works". `discord` has a name and no reporter, because the bot talks to Discord and the application never does.

## Reporting

```ts
import { adminAlertOver, reportAdminAlert } from '@/lib/admin-alerts/index.server'

// Something failed: report every failure. The category decides when it is worth a message.
await reportAdminAlert({ category: 'integrations', subject: 'spotify', facts: { problem: 'credentials' } })
// It works: report every success. It says something only if a failure was told.
await adminAlertOver({ category: 'integrations', subject: 'spotify' })
// One thing happened. `event` names it, so that reporting it twice counts once.
await reportAdminAlert({ category: 'correction_requests', subject: 'requests', facts: { record: 'venue' }, event: request.id })
```

* Category, subject and facts are checked by TypeScript where the call is written, and again when it runs.
* In a request, call it with [`afterAnswer`](../after-answer.ts), after the data is saved. In a job, `await` it.
* It returns what became of it and never throws: `delivered`, `failed`, `disabled` (not switched on, with the reason), `quiet` (on, and rightly silent) or `invalid`.
  Do not show it to a member.

**Never in an alert:** a name, an address, an amount, a private card, a note, an error text, a key. A report cannot carry them: subjects and facts are fixed words and
numbers, and the words of the message are in `categories.ts`.

## When something is said

| | A failure | News |
| --- | --- | --- |
| First message | After so many reports in a row, or at the second one after some time | At once |
| While it lasts | Again after `remindAfterHours` | What follows within the pause is one message with its number |
| The end | Told if the beginning was told and the category tells recoveries | |
| The same subject again | Not before `cooldownMinutes` have passed | The same |
| No report for `forgetAfterHours` | Taken as over, silently | What still waits is dropped |

**A failure that lasts,** with the scheduled jobs as the example (called every five minutes): two failures in a row say nothing. The third, or for a rare job the second after an hour, sends
"Notifications job is failing". Further failures are counted in silence. After 24 hours a reminder follows, "Still: ...", and again every 24 hours. When the job works once, "working again" with how
long it lasted. If it fails and recovers by turns, two alerts about it are at least an hour apart, and a new failure before "working again" went out continues the old one.

**Escalation** is one step: with `escalate: true` a reminder is more urgent than the first message (`warning`, the normal priority, becomes `critical`, the high one, which passes the phone's quiet hours).
The scheduled jobs do so. Nothing uses Pushover's emergency priority, which repeats until somebody confirms.

For all categories together: one attempt at a time, at most 10 in an hour and 40 in a day. What did not arrive is tried again after 5, 15, 45 and then every 60 minutes. After Pushover
refused a message (wrong key, used-up quota) nothing is tried for an hour. Another try happens with the next report, and with
`sendHeldAdminAlerts()`, the last step of the notification job: it takes the time the run has left, begins no message after it, and never makes the run a failed one. While alerts are not set up
it asks the database nothing; while nothing waits it asks once.

`delivered` means that Pushover accepted the message. An attempt without a usable answer is `unknown`: it may have arrived, and it is tried again, so one message can come twice.
**A failure to send is never an alert.** It is a line in the log and an attempt in the list; there is no category for Pushover, and the database refuses one.

## A new category

Example: tell the administrator when a member's import of shows stops halfway.

1. Add it to `categories.ts`:

   ```ts
   show_imports: defineAlert({
     label: 'Imports',
     description: 'An import of shows stops halfway. Several within an hour arrive as one alert.',
     status: 'active', onByDefault: false, severity: 'warning',
     rule: { kind: 'news', cooldownMinutes: 60, forgetAfterHours: 24 },
     subjects: { shows: 'Import of shows' },
     facts: z.strictObject({ saved: z.number().int().min(0) }),
     path: '/profile/settings/admin/bulk-importer',
     words: ({ count, facts }) => ({
       title: count === 1 ? 'An import stopped' : `${count} imports stopped`,
       message: `The last one had saved ${facts.saved} shows.`,
     }),
   }),
   ```

2. Report it where it happens:

   ```ts
   afterAnswer('Administrator alert', () => reportAdminAlert({ category: 'show_imports', subject: 'shows', facts: { saved }, event: importId }))
   ```

That is all. The switch appears in `GET /api/admin/monitoring`, off; every title gets "Show Tracker · " in front, so that it stands apart from the owner's other messages; the database, the sender and the settings stay as they are. `tests/administration/admin-alerts.test.mjs` goes through the
list and fails on a category that starts on without a decision, takes free text, or links outside Administration.

`onByDefault: { decision: 'DEC-…' }` is for a category the owner approved to start on; the test names those. It still needs the keys and the channel. `status: 'reserved'` keeps a category whose reports are not written yet out of sight.

**Another channel** is another function of the type `AlertSender` in `message.ts`.

## Setting it up

`PUSHOVER_APP_TOKEN` and `PUSHOVER_USER_KEY`, both secret, in the deployment's own settings and nowhere else. They are never stored in the database, shown, or part of an answer; the application says only
whether they are there. Production sends alerts. Any other deployment with keys of its own sends nothing but the administrator's test. Demo Mode refuses to start with them.

`/api/admin/monitoring` (full administrators): `GET` for state, switches and the newest attempts; `PATCH { enabled }` for the channel, `PATCH { category, enabled }` for one kind;
`POST /api/admin/monitoring/test` for a test, once a minute, also while alerts are off. Every change and every test is in the Audit Log with who made it.

**Who:** the routes ask `adminSession`, the three functions ask `private.is_admin()` again. Both mean a full administrator. A permission for one area of Administration (2.3.6) opens none of it, and none is to
be made for it.
