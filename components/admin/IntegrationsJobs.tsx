'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Award, Bell, BellRing, CalendarCheck, FileUp, Play, RefreshCw, RotateCcw, Timer } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ProgressBar } from '@/components/ui/progress'
import { ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/components/ui/toast'
import {
  stateForBackfill, stateForCalendarFeed, stateForDiscord, stateForPush, stateForReleaseMatching, stateForScheduler, stateForSpotify,
  type IntegrationFacts, type JobRun,
} from '@/lib/admin-integrations'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { INTEGRATION_TABS, INTEGRATION_TAB_LABELS, integrationTabFromSearch, integrationTabHref, type IntegrationTab } from '@/lib/admin-integrations-tabs'
import type { DiscordSettings } from '@/lib/discord-admin'
import { failureText } from '@/lib/failure-text'
import { MATCHING_PACE, STOP_LABEL, estimateBackfill, matchingAttention, matchingScheduler, schedulerLine, type MatchingRun } from '@/lib/release-apple-music'
import { DiscordTab, type DiscordLoad } from './DiscordAdmin'
import { Card, Facts, ago, environmentLabel, setLabel } from './IntegrationCard'
import { IntegrationsOverview } from './IntegrationsOverview'
import { PopularityCard } from './PopularityCard'
import './admin-directories.css'
import '@/components/releases/release-management.css'

// MAINT-22 (22C): Integrations & Jobs. One card per real integration or job, each with an honest state taken from facts
// that already exist (GET /api/admin/integrations). The only controls are the existing Apple Music matching actions
// (the same route, lease and request budget as Release Management, so no second runner can start). Nothing here shows a
// secret: configuration is "set" or "not set". No schedule is created and no backfill is started from this page.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; facts: IntegrationFacts }

const RELEASES_HREF = '/profile/settings/admin/releases?tab=apple-music'

export default function IntegrationsJobs() {
  return (
    <AdminWorkspaceLayout section="integrations" title="Integrations & Jobs" description="Spotify, Apple Music, Discord and the background jobs behind them. No secret is ever shown.">
      <Dashboard />
    </AdminWorkspaceLayout>
  )
}

function Dashboard() {
  const search = useSearchParams()
  const tab = integrationTabFromSearch(search.get('tab'))
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [discord, setDiscord] = useState<DiscordLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [discordAttempt, setDiscordAttempt] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [stale, setStale] = useState(false)
  const reload = useCallback(() => { setRefreshing(true); setStale(false); setAttempt((value) => value + 1); setDiscordAttempt((value) => value + 1) }, [])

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
      {(load.phase !== 'error' || tab === 'discord') && (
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
          {facts ? <IntegrationsOverview facts={facts} discord={discord} onOpen={openTab} /> : factsFallback}
        </TabsContent>
        <TabsContent value="music">
          {facts ? (
            <ul className="admin-cards">
              <SpotifyCard facts={facts} />
              <AppleMusicCard facts={facts} />
              <ReleaseMatchingCard status={facts.release_matching} cronConfigured={facts.cron_secret_configured} now={facts.generated_at} onChanged={reload} />
              <PopularityCard />
            </ul>
          ) : factsFallback}
        </TabsContent>
        <TabsContent value="discord">
          <DiscordTab load={discord} retired={facts ? <DiscordCard facts={facts} /> : null}
            onLoaded={(settings) => setDiscord({ phase: 'ready', settings, at: new Date().toISOString() })}
            onRetry={() => { setDiscord({ phase: 'loading' }); setDiscordAttempt((value) => value + 1) }} />
        </TabsContent>
        <TabsContent value="system">
          {facts ? (
            <ul className="admin-cards">
              <NotificationJobCard facts={facts} />
              <PushCard facts={facts} />
              <CalendarFeedCard facts={facts} />
              <BackfillCard facts={facts} />
              <ImportCard runs={facts.bulk_import.recent} />
            </ul>
          ) : factsFallback}
        </TabsContent>
      </Tabs>
    </div>
  )
}

function SpotifyCard({ facts }: { facts: IntegrationFacts }) {
  const spotify = facts.spotify
  const state = stateForSpotify(spotify)
  return (
    <Card title="Spotify release sync" icon={<SpotifyIcon />} state={state}
      summary={spotify.configured ? `${spotify.tracked} of ${spotify.artists} artists tracked · last check ${ago(spotify.newest_check, facts.generated_at)}` : 'Credentials not set'}
      lede={spotify.configured
        ? 'Looks for new releases from tracked artists. It has no schedule: it runs when a member refreshes releases on Music, or when the scheduled endpoint is called. The check times below are the only record.'
        : 'Spotify credentials are not set here, so artist search and release sync are unavailable.'}
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/artists">Manage artists</Link></Button>}>
      <Facts rows={[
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
    <Card title="Apple Music" icon={<AppleMusicIcon />} state="on_demand"
      summary={`${facts.apple_music.linked} of ${facts.apple_music.artists} artists linked`}
      lede="Uses Apple’s public search, which needs no key. All requests share one allowance of 15 a minute, and Apple Music never blocks saving a show, artist or release."
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/artists">Link artists</Link></Button>}>
      <Facts rows={[
        ['Credentials', 'None needed'],
        ['Artists linked', `${facts.apple_music.linked} of ${facts.apple_music.artists}`],
        ['Requests in the last minute', budget ? `${budget.total} of 15${budget.background ? ` (${budget.background} by matching)` : ''}` : 'Unknown'],
        ['Paused by Apple', budget?.paused ? 'Yes, briefly: requests wait' : 'No'],
      ]} />
    </Card>
  )
}

function runLine(run: MatchingRun): string {
  const searched = run.linked + run.unmatched + run.ambiguous + run.failed
  const parts = searched === 0 ? ['nothing searched'] : [`${searched} searched`, `${run.linked} linked`, ...(run.failed ? [`${run.failed} failed`] : [])]
  return parts.join(', ')
}

function ReleaseMatchingCard({ status, cronConfigured, now, onChanged }: { status: IntegrationFacts['release_matching']; cronConfigured: boolean; now: string; onChanged: () => void }) {
  const { showToast } = useToast()
  const [busy, setBusy] = useState<'switch' | 'run' | 'retry' | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const [error, setError] = useState('')
  const state = stateForReleaseMatching(status, now)

  const send = async (kind: 'switch' | 'run' | 'retry', init: RequestInit) => {
    setBusy(kind)
    setError('')
    try {
      const response = await fetch('/api/releases/apple-music/matching', { ...init, headers: { 'Content-Type': 'application/json' } })
      const data = await response.json().catch(() => ({})) as Record<string, unknown>
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.')
      return data
    } catch (caught) {
      setError(failureText(caught, 'Something went wrong. Try again.'))
      return null
    } finally {
      setBusy(null)
      setConfirmOff(false)
    }
  }

  const toggle = async (enabled: boolean) => {
    const data = await send('switch', { method: 'PATCH', body: JSON.stringify({ enabled }) })
    if (!data) return
    showToast({
      title: enabled ? 'Automatic matching on' : 'Automatic matching off',
      description: enabled
        ? status && matchingScheduler(status, now) === 'calling'
          ? 'Releases are searched in small batches on the schedule.'
          : 'Releases are searched once the scheduler calls. Until then, run a batch by hand.'
        : 'No further automatic searches. Links already made are kept.',
      type: 'success', duration: 5000,
    })
    onChanged()
  }

  const runAction = async (action: 'run' | 'retry_failed') => {
    const data = await send(action === 'run' ? 'run' : 'retry', {
      method: 'POST', body: JSON.stringify({ action }),
    })
    if (!data) return
    if (action === 'run') {
      showToast(data.status === 'busy'
        ? { title: 'A batch is already running', description: 'Try again when it finishes.', type: 'info', duration: 4000 }
        : { title: 'Batch finished', description: 'The run is listed below.', type: 'success', duration: 4000 })
    } else {
      const n = typeof data.retried === 'number' ? data.retried : 0
      showToast({ title: n ? 'Failed searches queued' : 'Nothing to retry', description: n ? `${n} due at the next run.` : 'No failed search is waiting.', type: 'success', duration: 4000 })
    }
    onChanged()
  }

  if (!status) {
    return <Card title="Apple Music release matching" icon={<AppleMusicIcon />} state="unknown" summary="Status could not be read" lede="The matching status could not be read." />
  }
  const c = status.counts
  const searchedOnce = c.all - c.not_searched
  const estimate = status.enabled ? estimateBackfill(c.due) : null
  return (
    <Card title="Apple Music release matching" icon={<AppleMusicIcon />} state={state}
      summary={`${status.enabled ? 'Automatic matching on' : 'Automatic matching off'} · ${c.linked} of ${c.all} releases linked${c.failed ? ` · ${c.failed} failed` : ''}`}
      lede={`${status.enabled ? 'On: scheduled runs search unlinked releases in small batches.' : 'Off: scheduled runs do nothing.'} Automatic matching needs both this switch and the external scheduler calling in every five minutes; this page does not create or change a schedule.`}
      actions={(
        <>
          {status.enabled
            ? <Button variant="outline" onClick={() => setConfirmOff(true)} disabled={busy !== null}>Turn off</Button>
            : <Button onClick={() => void toggle(true)} loading={busy === 'switch'} disabled={busy !== null}>Turn on automatic matching</Button>}
          <Button variant="outline" onClick={() => void runAction('run')} loading={busy === 'run'} disabled={busy !== null || status.running || c.due === 0}>
            <Play aria-hidden="true" />Run a batch now
          </Button>
          {c.failed > 0 && (
            <Button variant="outline" onClick={() => void runAction('retry_failed')} loading={busy === 'retry'} disabled={busy !== null}>
              <RotateCcw aria-hidden="true" />Retry failed searches
            </Button>
          )}
          <Button variant="ghost" asChild><Link href={RELEASES_HREF}>Open Releases</Link></Button>
        </>
      )}>
      <Facts rows={[
        ['Automatic matching', `${status.enabled ? 'On' : 'Off'}${status.changed_at ? ` since ${formatAdminTimestamp(status.changed_at)}${status.changed_by ? ` (${status.changed_by})` : ''}` : ''}`],
        ['Releases linked', `${c.linked} of ${c.all}`],
        ['Due now', String(c.due)],
        ['Not searched yet', String(c.not_searched)],
        ['Failed searches', String(c.failed)],
        ['Scheduler', schedulerLine(status, now, (iso) => ago(iso, now))],
        ['Last scheduled run', status.last_scheduled_run === undefined ? 'Not recorded by this database' : status.last_scheduled_run ? `${formatAdminTimestamp(status.last_scheduled_run.started_at)} · ${runLine(status.last_scheduled_run)}` : 'None recorded'],
        ['Schedule pace', `External cron (${setLabel(cronConfigured)}) · ~${MATCHING_PACE.releasesPerRun} per run, up to ${MATCHING_PACE.runsPerHour}/hr`],
        ['Shared Apple budget', `${status.budget.total} of 15/min (${status.budget.background} of 8/min background)${status.budget.paused ? ' · Paused by Apple' : ''}`],
      ]} />
      {matchingAttention(status, now).map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      {c.all > 0 && (
        <div className="release-matching-progress">
          <ProgressBar value={searchedOnce} max={c.all} label="Releases searched at least once" size="sm" />
          <p className="admin-card-lede">
            Initial search: {searchedOnce} of {c.all} searched at least once.
            {c.due > 0 ? ` ${c.due} ${c.due === 1 ? 'is' : 'are'} due now${estimate ? `, ${estimate} at the scheduled pace` : ''}.` : ' Nothing is due now.'}
          </p>
        </div>
      )}
      {status.runs.length > 0 ? (
        <div className="admin-runs-wrap">
          <table className="admin-runs">
            <caption className="sr-only">Recent matching runs</caption>
            <thead><tr><th scope="col">Started</th><th scope="col">How</th><th scope="col">Result</th><th scope="col">Ended</th></tr></thead>
            <tbody>
              {status.runs.map((run) => (
                <tr key={run.id}>
                  <td>{formatAdminTimestamp(run.started_at)}</td>
                  <td>{run.trigger === 'administrator' ? 'Administrator' : 'Scheduled'}</td>
                  <td>{runLine(run)}</td>
                  <td>{run.finished_at ? (run.stop_reason ? STOP_LABEL[run.stop_reason] : 'Finished') : 'Not finished'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="admin-card-lede">No run has been recorded.</p>}
      {error && <Alert tone="danger">{error}</Alert>}
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title="Turn off automatic matching?"
        description="No further releases are searched automatically; a batch already running finishes its current release. Links already made, manual links and Don't search choices are kept. You can still link releases by hand and run a batch here."
        confirmLabel="Turn off" loadingLabel="Turning off…" loading={busy === 'switch'} error={error}
        onConfirm={() => void toggle(false)} />
    </Card>
  )
}

function DiscordCard({ facts }: { facts: IntegrationFacts }) {
  const state = stateForDiscord(facts.discord)
  return (
    <Card title="Discord announcements" icon={<Bell aria-hidden="true" />} state={state}
      summary={environmentLabel(facts.environment)}
      lede={facts.discord.production
        ? 'New shows are announced to Discord from the production site. A failed announcement never blocks saving the show.'
        : 'Announcements are sent only from the production site, so they are off here. This keeps tests and previews out of the community’s Discord.'}>
      <Facts rows={[
        ['This deployment', environmentLabel(facts.environment)],
        ['Bot address', facts.discord.production ? setLabel(facts.discord.configured) : 'Not used here'],
      ]} />
    </Card>
  )
}

// V2.1 acceptance C-5: the notification engine, Web Push and the calendar feed, read only. "Verified working" means a recorded
// success, not that a setting is present; each card says what its state rests on. No control here starts or switches anything.

function NotificationJobCard({ facts }: { facts: IntegrationFacts }) {
  const job = facts.notifications.scheduler
  const state = stateForScheduler(job, facts.generated_at)
  return (
    <Card title="Scheduled notifications" icon={<Timer aria-hidden="true" />} state={state}
      summary={job.readable ? (job.last_success_at ? `Last success ${ago(job.last_success_at, facts.generated_at)}` : 'No success recorded') : 'Could not be read'}
      lede="Show changes, reminders and after-show prompts come from a notification job that a scheduler calls every five minutes. Nothing on this page starts or stops it.">
      <Facts rows={[
        ['Members are told it runs', job.told_active ? 'Yes' : 'No: members see “coming soon”'],
        ['Last run', job.readable ? (job.last_run ? `${formatAdminTimestamp(job.last_run.started_at)} · ${job.last_run.status}${job.last_run.error_code ? ` (${job.last_run.error_code})` : ''}` : 'None recorded') : 'Could not be read'],
        ['Last success', job.readable ? (job.last_success_at ? formatAdminTimestamp(job.last_success_at) : 'None recorded') : 'Could not be read'],
        ['Counts as working', 'A run succeeded in the last 15 minutes'],
      ]} />
    </Card>
  )
}

function PushCard({ facts }: { facts: IntegrationFacts }) {
  const push = facts.notifications.push
  const state = stateForPush(push)
  return (
    <Card title="Web Push" icon={<BellRing aria-hidden="true" />} state={state}
      summary={`Push keys ${push.configured ? 'set' : 'not set'}`}
      lede="Push needs the app’s push keys, and the scheduled notification job above sends it. Members pick a device in Settings > Notifications.">
      <Facts rows={[
        ['Push keys', setLabel(push.configured)],
        ['Last successful send', push.configured ? (push.readable ? (push.last_sent_at ? formatAdminTimestamp(push.last_sent_at) : 'None recorded') : 'Could not be read') : 'Not applicable'],
        ['Current health', 'Not measured here: a quiet spell proves nothing about push'],
      ]} />
    </Card>
  )
}

function CalendarFeedCard({ facts }: { facts: IntegrationFacts }) {
  const calendar = facts.notifications.calendar
  const state = stateForCalendarFeed(calendar)
  return (
    <Card title="Calendar feed" icon={<CalendarCheck aria-hidden="true" />} state={state}
      summary={`Gateway address ${calendar.configured ? 'set' : 'not set'}`}
      lede="Members subscribe their calendar to their Going shows through a separate gateway. Without its address no link can be made.">
      <Facts rows={[
        ['Gateway address', setLabel(calendar.configured)],
      ]} />
    </Card>
  )
}

function RunFacts({ run, none }: { run: JobRun | null; none: string }) {
  if (!run) return <p className="admin-card-lede">{none}</p>
  return <Facts rows={[['Last run', formatAdminTimestamp(run.at)], ['Result', run.summary], ...(run.by ? [['By', run.by] as [string, string]] : [])]} />
}

function BackfillCard({ facts }: { facts: IntegrationFacts }) {
  const state = stateForBackfill(facts.badge_backfill, facts.cron_secret_configured)
  return (
    <Card title="Badge backfill" icon={<Award aria-hidden="true" />} state={state}
      summary={facts.badge_backfill.last ? `Last run ${formatAdminTimestamp(facts.badge_backfill.last.at)}` : 'No run recorded'}
      lede="Re-checks achievements for every member. An operator runs it with the job secret, not from this page. Each run is logged with counts only."
      actions={<Button variant="ghost" asChild><Link href="/profile/settings/admin/audit">Open Audit Log</Link></Button>}>
      <RunFacts run={facts.badge_backfill.last} none="No run has been recorded in the audit log." />
    </Card>
  )
}

function ImportCard({ runs }: { runs: JobRun[] }) {
  return (
    <Card title="Bulk Import" icon={<FileUp aria-hidden="true" />} state="on_demand"
      summary={runs[0] ? `Last import ${formatAdminTimestamp(runs[0].at)}` : 'No import recorded'}
      lede="Runs only when an administrator approves a package. Recent imports:"
      actions={<Button variant="outline" asChild><Link href="/profile/settings/admin/bulk-importer">Open Bulk Import</Link></Button>}>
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
