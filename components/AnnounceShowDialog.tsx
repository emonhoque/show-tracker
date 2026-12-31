'use client'

import { useEffect, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'
import type { AnnouncementRequest, AnnouncementState } from '@/lib/show-announcement'
import { formatBostonDate } from '@/lib/time'
import type { Show } from '@/lib/types'

/** What became of the last request, and the button that fits it. No button while one waits. */
function words({ job }: AnnouncementState): { text: string; button: string | null } {
  if (!job) return { text: 'This show has not been announced on Discord.', button: 'Announce' }
  if (job.status === 'pending' || job.status === 'claiming') return { text: 'Waiting to be posted. It goes out in a few minutes.', button: null }
  if (job.status === 'sent') return { text: `Announced on ${job.sent_at ? formatBostonDate(job.sent_at) : 'Discord'}. Announce it again?`, button: 'Announce again' }
  if (job.status === 'uncertain') return { text: 'It may have been posted. Look in Discord first.', button: 'Announce anyway' }
  return { text: 'The last try failed.', button: 'Try again' }
}

/** Why a request would be refused now. */
function blocked({ online, channel, upcoming }: AnnouncementState): string | null {
  if (!upcoming) return 'Only an upcoming show that takes place can be announced.'
  if (!channel) return 'No Discord channel is set for shows. Set one under Admin, Discord.'
  if (!online) return 'The Discord bot has not been heard from for over an hour.'
  return null
}

export function AnnounceShowDialog({ show, onClose }: { show: Pick<Show, 'id' | 'title'>; onClose: () => void }) {
  const { showToast } = useToast()
  const [state, setState] = useState<AnnouncementState | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  /** Raised to read the state again. */
  const [reading, setReading] = useState(0)
  const url = `/api/shows/${show.id}/announcement`

  useEffect(() => {
    let listening = true
    void fetch(url, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as (AnnouncementState & { error?: string }) | null
        if (!response.ok || !body) throw new Error(body?.error || 'Could not check this show')
        if (listening) setState(body)
      })
      .catch((failed) => { if (listening) setError(failureText(failed, 'Could not check this show')) })
    return () => { listening = false }
  }, [url, reading])

  const announce = async () => {
    setError('')
    setSending(true)
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // Only an announcement that was, or may have been, posted has to be named to be sent again.
        body: JSON.stringify(state?.job && (state.job.status === 'sent' || state.job.status === 'uncertain') ? { again_of: state.job.id } : {}),
      })
      const body = await response.json().catch(() => null) as (AnnouncementRequest & { error?: string }) | null
      if (!response.ok || !body) throw new Error(body?.error || 'Could not announce this show')
      // Someone else asked in the meantime: show what there is now.
      if (body.result !== 'requested') return setReading((count) => count + 1)
      showToast({ type: 'success', title: 'It will be posted on Discord in a few minutes.' })
      onClose()
    } catch (failed) {
      setError(failureText(failed, 'Could not announce this show'))
    } finally {
      setSending(false)
    }
  }

  const said = state && words(state)
  const why = state && said?.button ? blocked(state) : null

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !sending) onClose() }}>
      <DialogContent size="confirm" busy={sending} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Announce on Discord</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm font-medium break-words">{show.title}</p>
          {said ? <p className="text-sm text-muted-foreground">{said.text}</p> : !error && <Spinner label="Checking" />}
          {why && <Alert tone="warning">{why}</Alert>}
          {error && <Alert tone="danger">{error}</Alert>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>{said && !said.button ? 'Close' : 'Cancel'}</Button>
          {said?.button && <Button type="button" onClick={() => void announce()} loading={sending} disabled={Boolean(why)}>{said.button}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
