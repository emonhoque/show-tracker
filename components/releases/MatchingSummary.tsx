'use client'

import Link from '@/components/PressLink'
import { Play, RotateCcw } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { matchingFlag, matchingWords } from '@/lib/admin-integrations'
import { integrationTabHref } from '@/lib/admin-integrations-tabs'
import { adminAgo } from '@/lib/admin-time'
import { useReleaseMatching } from '@/lib/hooks/use-release-matching'
import { matchingAttention, runSentence, type ReleaseCounts } from '@/lib/release-apple-music'

// V2.2 UI audit: automatic matching beside the list it fills. One line on how it stands, and the two actions that change this
// list: run a batch, and retry what failed. The switch, the schedule and the run history are on Integrations & Jobs.

export function MatchingSummary({ counts, refresh, onRan }: { counts: ReleaseCounts | null; refresh: number; onRan: () => void }) {
  const { load, busy, error, reload, run, retry } = useReleaseMatching({ refresh, onChanged: onRan })
  const open = (
    <Button variant="ghost" asChild><Link href={integrationTabHref('music', new URLSearchParams())}>Matching controls</Link></Button>
  )
  if (load.phase !== 'ready') {
    return (
      <section className="release-matching-summary" aria-label="Automatic Apple Music matching">
        <p className="release-matching-fine">{load.phase === 'loading' ? 'Loading automatic matching…' : 'Automatic matching status could not be read.'}</p>
        <div className="release-matching-actions">
          {load.phase === 'error' && <Button variant="outline" onClick={reload}>Try again</Button>}
          {open}
        </div>
      </section>
    )
  }
  const { status, at } = load
  const c = counts ?? status.counts
  const flag = matchingFlag(status, at)
  const last = status.runs[0]
  return (
    <section className="release-matching-summary" aria-label="Automatic Apple Music matching">
      <div className="release-matching-text">
        <p>{matchingWords(status, at)} · {c.linked} of {c.all} linked{c.failed > 0 ? ` · ${c.failed} failed` : ''} {flag && <Badge variant={flag.tone}>{flag.label}</Badge>}</p>
        <p className="release-matching-fine">{last ? `Last run ${adminAgo(last.started_at, at)}. ${runSentence(last)}` : 'No run has been recorded.'}</p>
      </div>
      <div className="release-matching-actions">
        <Button variant="outline" onClick={() => void run()} loading={busy === 'run'} disabled={busy !== null || status.running || c.due === 0}>
          <Play aria-hidden="true" />Run a batch now
        </Button>
        {c.failed > 0 && (
          <Button variant="outline" onClick={() => void retry()} loading={busy === 'retry'} disabled={busy !== null}>
            <RotateCcw aria-hidden="true" />Retry failed searches
          </Button>
        )}
        {open}
      </div>
      {matchingAttention(status, at).filter(({ tone }) => tone === 'warning').map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      {error && <Alert tone="danger">{error}</Alert>}
    </section>
  )
}
