import { z } from 'zod'
import { defineAlert, type AlertRegistry } from '@/lib/admin-alerts/define'
import { JOB_NAMES } from '@/lib/job-runs'
import { INTEGRATIONS_PATH } from '@/lib/admin-integrations-tabs'

/*
 * The one list of what administrators can be alerted to. A category names its switch, its default, how urgent it is, how much it takes before
 * something is said, and the words. Adding one is a change here and one call where it happens (README.md, "A new category"); the database, the
 * sender and the settings need nothing.
 *
 * `reserved`: the contract stands, and nothing in the application reports to it yet. Usage limits and data checks are: whether they are connected is the owner's decision.
 * Where the others are reported from is in README.md, "Who reports what".
 *
 * Five start on by the owner's decision of 2026-12-29, two start off. Nothing is recorded or sent for any of them until Pushover's two keys are set AND a full
 * administrator turned the channel on.
 *
 * No subject is Pushover itself: a failure to send an alert is recorded with the attempt and never becomes an alert.
 */

const times = (count: number) => (count === 1 ? 'once' : `${count} times in a row`)
/** The owner's decision 2 of 2026-12-29; its number in the register of decisions comes with the integration. */
const APPROVED = { decision: 'owner 2026-12-29' }
const jobs = `${INTEGRATIONS_PATH}?tab=system`

export const ADMIN_ALERTS = {
  correction_requests: defineAlert({
    label: 'Correction requests',
    description: 'A member asks for a correction. Several within half an hour arrive as one alert.',
    status: 'active', onByDefault: APPROVED, severity: 'info',
    rule: { kind: 'news', cooldownMinutes: 30, forgetAfterHours: 72 },
    subjects: { requests: 'Corrections' },
    facts: z.strictObject({ record: z.enum(['show', 'artist', 'venue', 'group', 'release']) }),
    path: '/profile/settings/admin/corrections',
    words: ({ count, facts }) => count === 1
      ? { title: 'New correction request', message: `A member asked for a correction of ${facts.record === 'artist' ? 'an' : 'a'} ${facts.record}.` }
      : { title: `${count} new correction requests`, message: `Members asked for ${count} corrections since the last alert.` },
  }),
  scheduled_jobs: defineAlert({
    label: 'Scheduled jobs',
    description: 'A background job fails three times in a row, or fails again after an hour. Still failing after a day, it is said again and more urgently. You are told when it works again.',
    status: 'active', onByDefault: APPROVED, severity: 'warning',
    rule: { kind: 'failure', after: { reports: 3, orMinutes: 60 }, cooldownMinutes: 60, remindAfterHours: 24, tellRecovery: true, escalate: true, forgetAfterHours: 72 },
    subjects: JOB_NAMES,
    facts: z.strictObject({}),
    path: jobs,
    words: ({ subject, count, lasting }) => ({ title: `${subject} job is failing`, message: `It has failed ${times(count)}, for ${lasting}. The list of runs names the step.` }),
  }),
  integrations: defineAlert({
    label: 'Integrations',
    description: 'An outside service keeps refusing or not answering, so that something no longer works. One failed request is never enough.',
    status: 'active', onByDefault: APPROVED, severity: 'warning',
    rule: { kind: 'failure', after: { reports: 5, orMinutes: 30 }, cooldownMinutes: 120, remindAfterHours: 72, tellRecovery: true, forgetAfterHours: 48 },
    subjects: {
      spotify: 'Spotify', apple_music: 'Apple Music', songstats: 'Songstats', weather: 'The weather service', weather_abroad: 'The weather service for cities abroad',
      nearby_places: 'The search for nearby places', picture_storage: 'Picture storage', invitation_email: 'Email to members', web_push: 'Web Push',
      // Nothing reports it: the bot talks to Discord by itself, the application never does.
      discord: 'Discord announcements',
    },
    // The kinds of lib/integrations/request.server.ts, and a key that is no longer accepted.
    facts: z.strictObject({ problem: z.enum(['timeout', 'rate_limited', 'not_found', 'rejected', 'unavailable', 'bad_response', 'credentials']) }),
    path: INTEGRATIONS_PATH,
    words: ({ subject, facts, lasting }) => ({
      title: `${subject} needs attention`,
      message: `${{
        timeout: 'It does not answer in time', rate_limited: 'It refuses because of its request limit', not_found: 'What is asked for is not there', rejected: 'It refuses the requests',
        unavailable: 'It cannot be reached', bad_response: 'Its answers cannot be read', credentials: 'It no longer accepts the key',
      }[facts.problem]}, for ${lasting}.`,
    }),
  }),
  usage_limits: defineAlert({
    label: 'Usage limits',
    description: 'Storage or a shared limit is nearly used up. Totals only, never whose.',
    status: 'reserved', onByDefault: false, severity: 'warning',
    rule: { kind: 'failure', after: { reports: 1 }, cooldownMinutes: 24 * 60, remindAfterHours: 7 * 24, tellRecovery: false, forgetAfterHours: 48 },
    subjects: { journal_storage: 'Journal photo storage', uploads: 'Picture uploads', new_records: 'New shows, venues and groups', new_artists: 'New artists', apple_music_requests: 'Apple Music requests' },
    facts: z.strictObject({ percent: z.number().int().min(0).max(1000) }),
    path: INTEGRATIONS_PATH,
    words: ({ subject, facts }) => ({ title: `${subject}: ${facts.percent}% of the limit`, message: facts.percent >= 100 ? 'The limit is reached.' : 'The limit is close.' }),
  }),
  data_integrity: defineAlert({
    label: 'Data checks',
    description: 'A check of Data Management finds a confirmed issue in shows, artists or venues. A count only.',
    status: 'reserved', onByDefault: false, severity: 'warning',
    rule: { kind: 'failure', after: { reports: 1 }, cooldownMinutes: 24 * 60, remindAfterHours: 7 * 24, tellRecovery: false, forgetAfterHours: 72 },
    subjects: { catalog: 'Shows, artists and venues' },
    facts: z.strictObject({ issues: z.number().int().min(1).max(100_000) }),
    path: '/profile/settings/admin/data',
    words: ({ facts }) => ({ title: 'Data Management found a problem', message: `${facts.issues} ${facts.issues === 1 ? 'record needs' : 'records need'} to be corrected.` }),
  }),
  administrator_access: defineAlert({
    label: 'Administrator access',
    description: 'Somebody becomes or stops being a full administrator, or single permissions of an administrator change. The Audit Log says who.',
    status: 'active', onByDefault: APPROVED, severity: 'critical',
    rule: { kind: 'news', cooldownMinutes: 5, forgetAfterHours: 72 },
    subjects: { full_administrators: 'Full administrators', permissions: 'Administrator permissions' },
    facts: z.strictObject({}),
    path: '/profile/settings/admin/audit',
    words: ({ subject, count }) => ({ title: `${subject} changed`, message: `${count === 1 ? 'One change' : `${count} changes`} of who may administer Show Tracker, or what. If it was not you, look at the Audit Log now.` }),
  }),
  operations: defineAlert({
    label: 'Maintenance',
    description: 'Clean-up or a check of the application itself does not work. You are told when it works again.',
    status: 'active', onByDefault: APPROVED, severity: 'critical',
    rule: { kind: 'failure', after: { reports: 2 }, cooldownMinutes: 6 * 60, remindAfterHours: 48, tellRecovery: true, forgetAfterHours: 72 },
    subjects: { retention: 'Clean-up of old records', journal_files: 'Clean-up of Journal photos', usage_counting: 'Counting of new entries', account_deletion: 'Deletion of accounts' },
    facts: z.strictObject({}),
    path: jobs,
    words: ({ subject, count, lasting }) => ({ title: `${subject} is failing`, message: `It has failed ${times(count)}, for ${lasting}.` }),
  }),
} satisfies AlertRegistry

export type AdminAlertCategory = keyof typeof ADMIN_ALERTS
