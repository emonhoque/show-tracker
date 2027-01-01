'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { useSearchParams } from 'next/navigation'
import { Award, BellRing, CalendarCheck, FileUp, ListChecks, RefreshCw, Timer } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ReturnScroll } from '@/components/ReturnScroll'
import { ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  INTEGRATION_STATE_LABELS, flagFor, notificationAttention, stateForBackfill, stateForCalendarFeed, stateForPush, stateForScheduler, stateForSpotify,
  type IntegrationFacts, type JobRun,
} from '@/lib/admin-integrations'
import { adminAgo, formatAdminTimestamp } from '@/lib/admin-time'
import { INTEGRATION_TABS, INTEGRATION_TAB_LABELS, integrationTabFromSearch, integrationTabHref, type IntegrationTab } from '@/lib/admin-integrations-tabs'
import { JOB_CALLS_PER_DAY, JOB_NAMES, runWords } from '@/lib/job-runs'
import type { DiscordSettings } from '@/lib/discord-admin'
import { AlertsTab, readMonitoring, type MonitoringLoad } from './AlertsAdmin'
import { DiscordTab, type DiscordLoad } from './DiscordAdmin'
import { Card, Facts, ago, environmentLabel, setLabel } from './IntegrationCard'
import { IntegrationsOverview } from './IntegrationsOverview'
import { PopularityCard } from './PopularityCard'
import { ReleaseMatchingCard } from './ReleaseMatchingCard'
import { SpotifyRefreshCard } from './SpotifyRefreshCard'
import './admin-directories.css'

// MAINT-22 (22C): Integrations & Jobs. One card per real integration or job, each saying what the records
// that already exist show (GET /api/admin/integrations). The only controls are the existing Apple Music matching actions
// (the same route, lease and request budget as Release Management, so no second runner can start). Nothing here shows a
// secret: configuration is "set" or "not set". No schedule is created and no backfill is started from this page.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; facts: IntegrationFacts }

export default function IntegrationsJobs() {
  return (
    <AdminWorkspaceLayout section="integrations" title="Integrations & Jobs" description="Spotify, Apple Music, Discord and the background jobs behind them. No secret is ever shown.">
      <ReturnScroll pageKey="admin:integrations" />
      <Dashboard />
    </AdminWorkspaceLayout>
  )
}

function Dashboard() {
  const search = useSearchParams()
  const tab = integrationTabFromSearch(search.get('tab'))
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [discord, setDiscord] = useState<DiscordLoad>({ phase: 'loading' })
  const [monitoring, setMonitoring] = useState<MonitoringLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [discordAttempt, setDiscordAttempt] = useState(0)
  const [monitoringAttempt, setMonitoringAttempt] = useState(0)
  const monitoringRead = useRef<AbortController | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [stale, setStale] = useState(false)
  const reload = useCallback(() => { setRefreshing(true); setStale(false); setAttempt((value) => value + 1); setDiscordAttempt((value) => value + 1); setMonitoringAttempt((value) => value + 1) }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/integrations', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.spotify) throw new Error('load')
        setLoad({ phase: 'ready', facts: data as IntegrationFacts })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoad((current) => (current.phase === 'ready' ? current : { phase: 'error' }))
        if (attempt > 0) setStale(true)
      })
      .finally(() => { if (!controller.signal.aborted) setRefreshing(false) })
    return () => controller.abort()
  }, [attempt])

  // The Discord settings load apart from the rest, so a failure of one never hides the other.
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/discord', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.destinations || !data?.bots) throw new Error('load')
        setDiscord({ phase: 'ready', settings: data as DiscordSettings, at: new Date().toISOString() })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setDiscord((current) => (current.phase === 'ready' ? current : { phase: 'error' }))
        if (discordAttempt > 0) setStale(true)
      })
    return () => controller.abort()
  }, [discordAttempt])

  // The alerts too (FT-0410).
  useEffect(() => {
    const controller = monitoringRead.current = new AbortController()
    readMonitoring(controller.signal)
      .then((next) => { if (!controller.signal.aborted) setMonitoring(next) })
      .catch(() => {
        if (controller.signal.aborted) return
        setMonitoring((current) => (current.phase === 'loading' ? { phase: 'error' } : current))
        if (monitoringAttempt > 0) setStale(true)
      })
    return () => controller.abort()
  }, [monitoringAttempt])

  // The tab is part of the address; replaceState keeps Back for leaving the page, and useSearchParams follows it.
  const openTab = (next: IntegrationTab) => {
    if (next !== tab) window.history.replaceState(null, '', integrationTabHref(next, new URLSearchParams(window.location.search)))
  }

  const facts = load.phase === 'ready' ? load.facts : null
  const retryFacts = () => { setLoad({ phase: 'loading' }); reload() }
  const factsFallback = load.phase === 'loading'
    ? <AdminRecordsLoading label="Loading integrations" />
    : <ErrorState title="Could not load integrations" description="Check your connection and try again." onRetry={retryFacts} />

  return (
    <div className="admin-directory-page">
      {/* When nothing could be read, the message below has its own Try again. */}
      {(load.phase !== 'error' || tab === 'discord' || tab === 'alerts') && (
        <div className="admin-directory-bar">
          <p className="admin-directory-count" role="status">{facts ? `Checked ${formatAdminTimestamp(facts.generated_at)} · ${environmentLabel(facts.environment)}` : load.phase === 'loading' ? 'Checking…' : ''}</p>
          <Button variant="outline" onClick={reload} loading={refreshing}><RefreshCw aria-hidden="true" />Check again</Button>
        </div>
      )}
      {stale && facts && <Alert tone="danger">Not everything could be checked again. What you see is from the last check that worked.</Alert>}
      <Tabs value={tab} onValueChange={(value) => openTab(value as IntegrationTab)} className="gap-5">
        <TabsList aria-label="Integrations & Jobs" className="w-full sm:w-fit">
          {INTEGRATION_TABS.map((id) => <TabsTrigger key={id} value={id} className="px-2 sm:px-3.5">{INTEGRATION_TAB_LABELS[id]}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="overview">
          {facts ? <IntegrationsOverview facts={facts} discord={discord} monitoring={monitoring} onOpen={openTab} /> : factsFallback}
        </TabsContent>
        <TabsContent value="music">
          {facts ? (
            <ul className="admin-cards">
              <SpotifyCard facts={facts} />
              {facts.spotify_refresh !== undefined && <SpotifyRefreshCard facts={facts} onChanged={reload} />}
              <AppleMusicCard facts={facts} />
              <ReleaseMatchingCard facts={facts} onChanged={reload} />
              <PopularityCard />
            </ul>
          ) : factsFallback}
        </TabsContent>
        <TabsContent value="discord">
          <DiscordTab load={discord}
            onLoaded={(settings) => setDiscord({ phase: 'ready', settings, at: new Date().toISOString() })}
            onRetry={() => { setDiscord({ phase: 'loading' }); setDiscordAttempt((value) => value + 1) }} />
        </TabsContent>
        <TabsContent value="system">
          {facts ? (
            <ul className="admin-cards">
              <NotificationJobCard facts={facts} />
              <JobRunsCard facts={facts} />
              <PushCard facts={facts} />
              <CalendarFeedCard facts={facts} />
              <BackfillCard facts={facts} />
              <ImportCard runs={facts.bulk_import.recent} now={facts.generated_at} />
            </ul>
          ) : factsFallback}
        </TabsContent>
        <TabsContent value="alerts">
          {/* A read that is still under way may be older than the change it would overwrite. */}
          <AlertsTab load={monitoring}
            onLoaded={(next) => { monitoringRead.current?.abort(); setMonitoring(next) }}
            onReread={() => setMonitoringAttempt((value) => value + 1)}
            onRetry={() => { setMonitoring({ phase: 'loading' }); setMonitoringAttempt((value) => value + 1) }} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function SpotifyCard({ facts }: { facts: IntegrationFacts }) {
  const spotify = facts.spotify
  const state = stateForSpotify(spotify)
  return (
    <Card title="Spotify release sync" icon={<SpotifyIcon />} flag={flagFor(state)}
      summary={spotify.configured ? `${spotify.tracked} of ${spotify.artists} artists tracked${spotify.tracked ? ` · last checked ${adminAgo(spotify.newest_check, facts.generated_at)}` : ''}` : 'Credentials not set'}
      lede={spotify.configured
        ? 'Looks for new releases from tracked artists. It has no schedule: it runs when a member refreshes releases on Music, or when the scheduled endpoint is called. The check times below are the only record.'
        : 'Spotify credentials are not set here, so artist search and release sync are unavailable.'}
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/artists">Manage artists</Link></Button>}>
      <Facts rows={[
        ['Status', INTEGRATION_STATE_LABELS[state]],
        ['Credentials', setLabel(spotify.configured)],
        ['Tracked artists', `${spotify.tracked} of ${spotify.artists}`],
        ['Most recent check', ago(spotify.newest_check, facts.generated_at)],
        ['Oldest check', ago(spotify.oldest_check, facts.generated_at)],
        ['Job secret', setLabel(facts.cron_secret_configured)],
      ]} />
    </Card>
  )
}

function AppleMusicCard({ facts }: { facts: IntegrationFacts }) {
  const budget = facts.release_matching?.budget
  return (
    <Card title="Apple Music" icon={<AppleMusicIcon />}
      summary={`${facts.apple_music.linked} of ${facts.apple_music.artists} artists linked`}
      lede="Uses Apple’s public search, which needs no key. All requests share one allowance of 15 a minute, and Apple Music never blocks saving a show, artist or release."
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/artists">Link artists</Link></Button>}>
      <Facts rows={[
        ['Status', 'On demand'],
        ['Credentials', 'None needed'],
        ['Artists linked', `${facts.apple_music.linked} of ${facts.apple_music.artists}`],
        ['Requests in the last minute', budget ? `${budget.total} of 15${budget.background ? ` (${budget.background} by matching)` : ''}` : 'Unknown'],
        ['Paused by Apple', budget?.paused ? 'Yes, briefly: requests wait' : 'No'],
      ]} />
    </Card>
  )
}

// V2.1 acceptance C-5: the notification engine, Web Push and the calendar feed, read only. "Verified working" means a recorded
// success, not that a setting is present; each card says what its state rests on. No control here starts or switches anything.

function NotificationJobCard({ facts }: { facts: IntegrationFacts }) {
  const job = facts.notifications.scheduler
  const state = stateForScheduler(job, facts.generated_at)
  // Working while members are told it is off is worth a look too: the label follows what the Overview lists.
  const mismatch = state === 'verified' && !job.told_active
  const notice = notificationAttention({ ...facts.notifications, push: { configured: false, readable: true, last_sent_at: null } }, facts.generated_at)
  return (
    <Card title="Scheduled notifications" icon={<Timer aria-hidden="true" />} flag={mismatch ? flagFor('attention') : flagFor(state)}
      summary={!job.readable ? 'The run record could not be read' : `${state === 'disabled' ? 'Off · ' : ''}${job.last_success_at ? `${state === 'disabled' ? 'last' : 'Last'} succeeded ${adminAgo(job.last_success_at, facts.generated_at)}` : state === 'disabled' ? 'no run recorded' : 'No success recorded'}`}
      lede="Show changes, reminders and after-show prompts come from a notification job that a scheduler calls every five minutes. Nothing on this page starts or stops it.">
      {/* The label already says that the run failed or the record was not read; a warning needs its reason. */}
      {(state === 'attention' || mismatch) && notice.map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      <Facts rows={[
        ['Status', INTEGRATION_STATE_LABELS[state]],
        ['Members are told it runs', job.told_active ? 'Yes' : 'No: members see “coming soon”'],
        ['Last run', job.readable ? (job.last_run ? `${formatAdminTimestamp(job.last_run.started_at)} · ${job.last_run.status}${job.last_run.error_code ? ` (${job.last_run.error_code})` : ''}` : 'None recorded') : 'Could not be read'],
        ['Last success', job.readable ? (job.last_success_at ? formatAdminTimestamp(job.last_success_at) : 'None recorded') : 'Could not be read'],
        ['Counts as working', 'A run succeeded in the last 15 minutes'],
      ]} />
    </Card>
  )
}

/** Both scheduled jobs from one list. A stopped scheduler, or calls that get lost on the way, show as a low day. */
function JobRunsCard({ facts }: { facts: IntegrationFacts }) {
  const jobs = facts.notifications.jobs
  return (
    <Card title="Scheduled job runs" icon={<ListChecks aria-hidden="true" />}
      summary={jobs ? `Last 24 hours: ${jobs.last_day.notifications} notification runs, ${jobs.last_day['apple-music-releases']} Apple Music runs${jobs.failed_last_day ? ` · ${jobs.failed_last_day} failed` : ''}` : 'No list of runs to show'}
      lede={jobs
        ? `Every five minutes the scheduler calls the notification and Apple Music jobs, which makes ${JOB_CALLS_PER_DAY} runs of each in a full day. A lower number means that calls did not arrive or that a run was cut off. Spotify metadata is refreshed once a day in daily parts, each item about once a week.`
        : 'The list of runs could not be read, or this copy has no scheduled jobs.'}>
      {jobs && (jobs.runs.length === 0 ? <p className="admin-card-lede">No run has been recorded.</p> : (
        <div className="admin-runs-wrap">
          <table className="admin-runs admin-runs-stack" role="table">
            <caption className="sr-only">Newest runs of the scheduled jobs, and the newest failures of the last 24 hours</caption>
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Started</th><th scope="col" role="columnheader">Job</th><th scope="col" role="columnheader">Result</th></tr></thead>
            <tbody role="rowgroup">
              {jobs.runs.map((run) => (
                <tr key={`${run.job} ${run.started_at}`} role="row">
                  <td role="cell">{formatAdminTimestamp(run.started_at)}</td>
                  <td role="cell" data-label="Job">{JOB_NAMES[run.job]}</td>
                  <td role="cell" data-label="Result">{runWords(run)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </Card>
  )
}

function PushCard({ facts }: { facts: IntegrationFacts }) {
  const push = facts.notifications.push
  const state = stateForPush(push)
  const week = Object.entries(facts.notifications.jobs?.push_week ?? {})
  return (
    <Card title="Web Push" icon={<BellRing aria-hidden="true" />} flag={flagFor(state)}
      summary={!push.configured ? 'Off · push keys not set' : !push.readable ? 'Push keys set · the send record could not be read' : push.last_sent_at ? `Push keys set · last sent ${adminAgo(push.last_sent_at, facts.generated_at)}` : 'Push keys set · nothing sent yet'}
      lede="Push needs the app’s push keys, and the scheduled notification job above sends it. Members pick a device in Settings > Notifications.">
      <Facts rows={[
        ['Status', INTEGRATION_STATE_LABELS[state]],
        ['Push keys', setLabel(push.configured)],
        ['Last successful send', push.configured ? (push.readable ? (push.last_sent_at ? formatAdminTimestamp(push.last_sent_at) : 'None recorded') : 'Could not be read') : 'Not applicable'],
        ...(week.length ? [['Last 7 days', week.map(([outcome, count]) => `${count} ${outcome}`).join(', ')] as [string, string]] : []),
        ['Current health', 'Not measured here: a quiet spell proves nothing about push'],
      ]} />
    </Card>
  )
}

function CalendarFeedCard({ facts }: { facts: IntegrationFacts }) {
  const calendar = facts.notifications.calendar
  return (
    <Card title="Calendar feed" icon={<CalendarCheck aria-hidden="true" />}
      summary={calendar.configured ? 'Gateway address set' : 'Off · gateway address not set'}
      lede="Members subscribe their calendar to their Going shows through a separate gateway. Without its address no link can be made.">
      <Facts rows={[
        ['Status', INTEGRATION_STATE_LABELS[stateForCalendarFeed(calendar)]],
        ['Gateway address', setLabel(calendar.configured)],
      ]} />
    </Card>
  )
}

function BackfillCard({ facts }: { facts: IntegrationFacts }) {
  const last = facts.badge_backfill.last
  const state = stateForBackfill(facts.badge_backfill, facts.cron_secret_configured)
  return (
    <Card title="Badge backfill" icon={<Award aria-hidden="true" />} flag={flagFor(state)}
      summary={!facts.cron_secret_configured ? 'Job secret not set, so it cannot run' : last ? `Last run ${state === 'successful' ? 'succeeded ' : ''}${adminAgo(last.at, facts.generated_at)}` : 'No run recorded'}
      lede="Re-checks achievements for every member. An operator runs it with the job secret, not from this page. Each run is logged with counts only."
      actions={<Button variant="ghost" asChild><Link href="/profile/settings/admin/audit">Open Audit Log</Link></Button>}>
      <Facts rows={[
        ['Status', INTEGRATION_STATE_LABELS[state]],
        ['Job secret', setLabel(facts.cron_secret_configured)],
        ['Last run', last ? formatAdminTimestamp(last.at) : 'None in the audit log'],
        ...(last ? [['Result', last.summary] as [string, string]] : []),
        ...(last?.by ? [['By', last.by] as [string, string]] : []),
      ]} />
    </Card>
  )
}

function ImportCard({ runs, now }: { runs: JobRun[]; now: string }) {
  return (
    <Card title="Import & Export" icon={<FileUp aria-hidden="true" />}
      summary={runs[0] ? `Last import ${adminAgo(runs[0].at, now)}` : 'No import recorded'}
      lede="Runs only when an administrator approves a package. Recent imports:"
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/bulk-importer">Open Import &amp; Export</Link></Button>}>
      {runs.length === 0
        ? <p className="admin-card-lede">No import has been recorded.</p>
        : (
          <ul className="admin-samples">
            {runs.map((run) => <li key={`${run.at}-${run.summary}`}>{run.summary} <span>· {formatAdminTimestamp(run.at)}{run.by ? ` · ${run.by}` : ''}</span></li>)}
          </ul>
        )}
    </Card>
  )
}
