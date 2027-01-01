'use client'

import { useState } from 'react'
import { Play, RotateCcw } from 'lucide-react'
import Link from '@/components/PressLink'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ProgressBar } from '@/components/ui/progress'
import type { IntegrationFacts } from '@/lib/admin-integrations'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { artistPath } from '@/lib/entities'
import { useSpotifyRefresh } from '@/lib/hooks/use-spotify-refresh'
import { runWords } from '@/lib/job-runs'
import {
  isSpotifyRefreshWaiting, spotifyRefreshFlag, spotifyRefreshNotices, spotifyRefreshPauseLabel, spotifyRefreshTotals,
  spotifyRefreshWords, type SpotifyRefreshStatus,
} from '@/lib/spotify-refresh'
import { Card, Facts, ago, setLabel } from './IntegrationCard'
import '@/components/releases/release-management.css'

// FT-0414: the card in Integrations & Jobs for the unified weekly Spotify metadata refresh
// (artists, releases, and Top Picks music_references). Starts off pending the DR-543 terms review.

const TITLE = 'Spotify metadata refresh'

export function SpotifyRefreshCard({ facts, onChanged }: { facts: IntegrationFacts; onChanged: () => void }) {
  if (process.env.NEXT_PUBLIC_SHOW_TRACKER_DEMO === '1') {
    return (
      <Card title={TITLE} icon={<SpotifyIcon />} summary="Not available in the demo"
        lede="Spotify metadata refresh is not connected in the demo. The demo never requests Spotify." />
    )
  }
  if (!facts.spotify_refresh) {
    return (
      <Card title={TITLE} icon={<SpotifyIcon />} flag={spotifyRefreshFlag(null, facts.spotify.configured, facts.generated_at)}
        summary="The status could not be read" lede="The Spotify refresh status could not be read. Use Check again above." />
    )
  }
  return (
    <RefreshCard
      known={{ status: facts.spotify_refresh, at: facts.generated_at }}
      configured={facts.spotify.configured}
      cronConfigured={facts.cron_secret_configured}
      onChanged={onChanged}
    />
  )
}

function RefreshCard({ known, configured, cronConfigured, onChanged }: {
  known: { status: SpotifyRefreshStatus; at: string }
  configured: boolean
  cronConfigured: boolean
  onChanged: () => void
}) {
  const { load, busy, error, clearError, toggle, run, retry } = useSpotifyRefresh({ known, onChanged })
  const [confirmPause, setConfirmPause] = useState(false)
  const { status, at: now } = load.phase === 'ready' ? load : known
  const totals = spotifyRefreshTotals(status)
  const waiting = isSpotifyRefreshWaiting(status, now)
  const notices = spotifyRefreshNotices(status, configured, now)
  const { artists, releases, references } = status.coverage

  return (
    <Card
      title={TITLE}
      icon={<SpotifyIcon />}
      flag={spotifyRefreshFlag(status, configured, now)}
      summary={`${spotifyRefreshWords(status, configured, now)} · ${totals.fresh} of ${totals.covered} fresh in 7d${totals.failed ? ` · ${totals.failed} failed` : ''}`}
      lede={status.enabled
        ? 'Refreshes linked artists, releases and Top Picks references from Spotify about once every seven days in daily parts, reusing what the Music Bot already read.'
        : 'Off: no scheduled refresh runs until turned on. You can still run the next daily part or retry failed items by hand within Spotify’s limits.'}
      actions={(
        <>
          {status.enabled
            ? <Button variant="outline" onClick={() => { clearError(); setConfirmPause(true) }} disabled={busy !== null}>Pause automatic refresh</Button>
            : <Button onClick={() => void toggle(true)} loading={busy === 'switch'} disabled={busy !== null}>Resume automatic refresh</Button>}
          <Button variant="outline" onClick={() => void run()} loading={busy === 'run'} disabled={busy !== null || status.running || waiting || !configured}>
            <Play aria-hidden="true" />Run next part
          </Button>
          {totals.failed > 0 && (
            <Button variant="outline" onClick={() => void retry()} loading={busy === 'retry'} disabled={busy !== null || status.running || waiting || !configured}>
              <RotateCcw aria-hidden="true" />Retry failed
            </Button>
          )}
        </>
      )}
    >
      {notices.map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}

      <dl className="release-matching-figures">
        <div><dt>Artists (7d)</dt><dd>{artists.fresh_7d} of {artists.total}</dd></div>
        <div><dt>Releases (7d)</dt><dd>{releases.fresh_7d} of {releases.total}</dd></div>
        <div><dt>Top Picks (7d)</dt><dd>{references.fresh_7d} of {references.total}</dd></div>
        <div><dt>Overdue (&gt;8d)</dt><dd>{totals.overdue}</dd></div>
        <div><dt>Failed</dt><dd>{totals.failed}</dd></div>
        <div><dt>No longer at Spotify</dt><dd>{totals.gone}</dd></div>
        <div><dt>From Music Bot (7d)</dt><dd>{status.requests.taken_from_bot_7d}</dd></div>
        <div><dt>Requests used</dt><dd>{status.requests.today} today · {status.requests.last_7d} in 7d</dd></div>
      </dl>

      {totals.covered > 0 && (
        <div className="release-matching-progress">
          <ProgressBar value={totals.fresh} max={totals.covered} label="Covered items refreshed in the last 7 days" size="sm" />
          <p className="admin-card-lede">
            Covered: {artists.total} artists, {releases.total} releases, and {references.total} Top Picks references.
            {releases.from_bot_7d > 0 ? ` ${releases.from_bot_7d} releases currently fresh from the Music Bot.` : ''}
          </p>
        </div>
      )}

      <Facts rows={[
        ['Automatic refresh', `${status.enabled ? 'On' : 'Off (paused)'}${status.changed_at ? ` since ${formatAdminTimestamp(status.changed_at)}${status.changed_by ? ` (${status.changed_by})` : ''}` : ''}`],
        ['Last successful run', status.last_success_at ? `${formatAdminTimestamp(status.last_success_at)} (${ago(status.last_success_at, now)})` : 'None recorded'],
        ['Next scheduled run', waiting ? `Waiting until ${formatAdminTimestamp(status.paused_until!)}` : status.enabled ? 'At the next scheduled daily run' : 'Paused (off)'],
        ['Spotify asking to wait', waiting ? `Yes, until ${formatAdminTimestamp(status.paused_until!)} (${spotifyRefreshPauseLabel(status.pause_reason)})` : 'No'],
        ['Music Bot waiting time', status.bot_last_claim_at ? `Unknown (not reported by bot · last claim ${ago(status.bot_last_claim_at, now)})` : 'Unknown (not reported by bot)'],
        ['Job secret', setLabel(cronConfigured)],
      ]} />

      {status.name_mismatches.length > 0 && (
        <div className="grid gap-2">
          <p className="admin-card-lede">
            Differing artist names at Spotify ({artists.name_mismatches}): artist names are kept as stored and never changed automatically.
          </p>
          <ul className="integrations-rows">
            {status.name_mismatches.map((m) => (
              <li key={m.artist_id}>
                <span className="integrations-row-text">
                  <Link href={artistPath({ id: m.artist_id, slug: m.slug })} className="underline">{m.artist_name}</Link>
                  {' '}· Spotify says “{m.spotify_name}”
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {status.runs.length > 0 ? (
        <div className="admin-runs-wrap">
          <table className="admin-runs admin-runs-stack" role="table">
            <caption className="sr-only">Recent Spotify refresh runs</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Started</th>
                <th scope="col" role="columnheader">Status</th>
                <th scope="col" role="columnheader">Result</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {status.runs.map((entry) => (
                <tr key={entry.started_at} role="row">
                  <td role="cell">{formatAdminTimestamp(entry.started_at)}</td>
                  <td role="cell" data-label="Status">{entry.status}</td>
                  <td role="cell" data-label="Result">{runWords(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="admin-card-lede">No refresh run has been recorded.</p>}

      {error && !confirmPause && <Alert tone="danger">{error}</Alert>}

      <ConfirmDialog
        open={confirmPause}
        onOpenChange={setConfirmPause}
        title="Pause automatic Spotify refresh?"
        description="Scheduled daily runs will stop until you resume. Stored artists, releases and Top Picks stay as they are, and you can still run parts by hand."
        confirmLabel="Pause"
        loadingLabel="Pausing…"
        loading={busy === 'switch'}
        error={error}
        onConfirm={() => { void toggle(false).then((done) => { if (done) setConfirmPause(false) }) }}
      />
    </Card>
  )
}
