'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { Play, RotateCcw } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ProgressBar } from '@/components/ui/progress'
import { flagFor, matchingFlag, matchingWords, type IntegrationFacts } from '@/lib/admin-integrations'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { useReleaseMatching } from '@/lib/hooks/use-release-matching'
import { MATCHING_PACE, STOP_LABEL, estimateBackfill, matchingAttention, runSentence, schedulerLine, type MatchingStatus } from '@/lib/release-apple-music'
import { Card, Facts, ago, setLabel } from './IntegrationCard'
import '@/components/releases/release-management.css'

// V2.2 UI audit: the only place with every figure and control of the automatic Apple Music matching. Release Management keeps
// a line and the actions that belong beside its list. No schedule is created or changed here.

const TITLE = 'Apple Music release matching'

export function ReleaseMatchingCard({ facts, onChanged }: { facts: IntegrationFacts; onChanged: () => void }) {
  if (!facts.release_matching) {
    return <Card title={TITLE} icon={<AppleMusicIcon />} flag={flagFor('unknown')} summary="The status could not be read" lede="The matching status could not be read. Use Check again above." />
  }
  return <Matching known={{ status: facts.release_matching, at: facts.generated_at }} cronConfigured={facts.cron_secret_configured} onChanged={onChanged} />
}

function Matching({ known, cronConfigured, onChanged }: { known: { status: MatchingStatus; at: string }; cronConfigured: boolean; onChanged: () => void }) {
  const { load, busy, error, clearError, toggle, run, retry } = useReleaseMatching({ known, onChanged })
  const [confirmOff, setConfirmOff] = useState(false)
  const { status, at: now } = load.phase === 'ready' ? load : known
  const c = status.counts
  const searchedOnce = c.all - c.not_searched
  const estimate = status.enabled ? estimateBackfill(c.due) : null
  const last = status.last_scheduled_run
  return (
    <Card title={TITLE} icon={<AppleMusicIcon />} flag={matchingFlag(status, now)}
      summary={`${matchingWords(status, now)} · ${c.linked} of ${c.all} releases linked${c.failed ? ` · ${c.failed} failed` : ''}`}
      lede={status.enabled
        ? 'Unlinked releases are searched on the server in small batches, and again every day until they are linked or set to “Don’t search”. This needs an outside scheduler to call every five minutes; nothing on this page creates or changes a schedule.'
        : 'Off: nothing is searched automatically. Turned on, every unlinked release is searched in small batches on the server, then once a day. This also needs an outside scheduler to call every five minutes; nothing on this page creates or changes a schedule.'}
      actions={(
        <>
          {status.enabled
            ? <Button variant="outline" onClick={() => { clearError(); setConfirmOff(true) }} disabled={busy !== null}>Turn off</Button>
            : <Button onClick={() => void toggle(true)} loading={busy === 'switch'} disabled={busy !== null}>Turn on automatic matching</Button>}
          <Button variant="outline" onClick={() => void run()} loading={busy === 'run'} disabled={busy !== null || status.running || c.due === 0}>
            <Play aria-hidden="true" />Run a batch now
          </Button>
          {c.failed > 0 && (
            <Button variant="outline" onClick={() => void retry()} loading={busy === 'retry'} disabled={busy !== null}>
              <RotateCcw aria-hidden="true" />Retry failed searches
            </Button>
          )}
          <Button variant="ghost" asChild><Link href="/profile/settings/admin/releases?tab=apple-music">Open Releases</Link></Button>
        </>
      )}>
      {matchingAttention(status, now).map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      <dl className="release-matching-figures">
        <div><dt>Linked</dt><dd>{c.linked} of {c.all}</dd></div>
        <div><dt>Automatic</dt><dd>{c.automatic}</dd></div>
        <div><dt>Manual</dt><dd>{c.manual}</dd></div>
        <div><dt>Not searched yet</dt><dd>{c.not_searched}</dd></div>
        <div><dt>No match yet</dt><dd>{c.unmatched}</dd></div>
        <div><dt>Failed</dt><dd>{c.failed}</dd></div>
        <div><dt>Don&apos;t search</dt><dd>{c.disabled}</dd></div>
        <div><dt>Due now</dt><dd>{c.due}</dd></div>
      </dl>
      {c.all > 0 && (
        <div className="release-matching-progress">
          <ProgressBar value={searchedOnce} max={c.all} label="Releases searched at least once" size="sm" />
          <p className="admin-card-lede">
            Initial search: {searchedOnce} of {c.all} searched at least once.
            {c.due > 0 ? ` ${c.due} ${c.due === 1 ? 'is' : 'are'} due now${estimate ? `, ${estimate} at the scheduled pace` : ''}.` : ' Nothing is due now.'}
          </p>
        </div>
      )}
      <Facts rows={[
        ['Automatic matching', `${status.enabled ? 'On' : 'Off'}${status.changed_at ? ` since ${formatAdminTimestamp(status.changed_at)}${status.changed_by ? ` (${status.changed_by})` : ''}` : ''}`],
        ['Scheduler', schedulerLine(status, now, (iso) => ago(iso, now))],
        ['Last scheduled run', last === undefined ? 'Not recorded by this database' : last ? `${formatAdminTimestamp(last.started_at)} · ${runSentence(last)}` : 'None recorded'],
        ['Schedule pace', `Job secret ${setLabel(cronConfigured).toLowerCase()} · about ${MATCHING_PACE.releasesPerRun} per run, up to ${MATCHING_PACE.runsPerHour} an hour`],
        ['Shared Apple budget', `${status.budget.total} of 15 a minute (${status.budget.background} of 8 by matching)${status.budget.paused ? ' · paused by Apple' : ''}`],
      ]} />
      {status.runs.length > 0 ? (
        <div className="admin-runs-wrap">
          <table className="admin-runs admin-runs-stack" role="table">
            <caption className="sr-only">Recent matching runs</caption>
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Started</th><th scope="col" role="columnheader">How</th><th scope="col" role="columnheader">Result</th><th scope="col" role="columnheader">Ended</th></tr></thead>
            <tbody role="rowgroup">
              {status.runs.map((entry) => (
                <tr key={entry.id} role="row">
                  <td role="cell">{formatAdminTimestamp(entry.started_at)}</td>
                  <td role="cell" data-label="How">{entry.trigger === 'administrator' ? 'Administrator' : 'Scheduled'}</td>
                  <td role="cell" data-label="Result">{runSentence(entry)}</td>
                  <td role="cell" data-label="Ended">{entry.finished_at ? (entry.stop_reason ? STOP_LABEL[entry.stop_reason] : 'Finished') : 'Not finished'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="admin-card-lede">No run has been recorded.</p>}
      {error && !confirmOff && <Alert tone="danger">{error}</Alert>}
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title="Turn off automatic matching?"
        description="No further releases are searched automatically; a batch already running finishes its current release. Links already made, manual links and Don't search choices are kept. You can still link releases by hand and run a batch here."
        confirmLabel="Turn off" loadingLabel="Turning off…" loading={busy === 'switch'} error={error}
        onConfirm={() => { void toggle(false).then((done) => { if (done) setConfirmOff(false) }) }} />
    </Card>
  )
}
