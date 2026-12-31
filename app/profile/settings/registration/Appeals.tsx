'use client'

import { useCallback, useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Inbox } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { Appeal, AppealList } from '@/lib/accounts/appeals'
import { APPEAL_MAX } from '@/lib/accounts/status'
import { accountErrors } from '@/lib/accounts/words'
import { formatAdminDate } from '@/lib/admin-time'
import { answerAppeal, readAppeals, type AdminAccountOutcome } from './account-actions'
import { MemberAccountDialog, type AccountTarget } from './MemberAccountDialog'
import './appeals.css'

type View = 'open' | 'answered'
const VIEWS = [{ value: 'open', label: 'Open' }, { value: 'answered', label: 'Answered' }] as const

/** Appeals of members against a suspension or a deletion. Answering changes nothing about the account; the two steps that do are offered beside it. */
export function Appeals({ initial }: { initial: AppealList | null }) {
  const router = useRouter()
  const { showToast } = useToast()
  const [view, setView] = useState<View>('open')
  const [list, setList] = useState<AppealList | 'failed' | null>(initial ?? 'failed')
  const [answering, setAnswering] = useState<Appeal | null>(null)
  const [deciding, setDeciding] = useState<AccountTarget | null>(null)
  const load = useCallback(async (next: View) => {
    setList(await readAppeals(next).catch(() => null) ?? 'failed')
  }, [])
  const show = (next: View) => { setView(next); setList(null); void load(next) }
  const done = (title: string, emailed: boolean) => {
    setAnswering(null)
    setDeciding(null)
    showToast({ title, description: emailed ? undefined : 'The email to them could not be sent.', type: emailed ? 'success' : 'error' })
    void load(view)
    router.refresh() // the number on the tab
  }
  return (
    <section aria-label="Appeals" className="appeals">
      <SegmentedControl label="Appeals to show" options={VIEWS} value={view} onValueChange={show} />
      {list === null ? <AdminRecordsLoading label="Loading appeals" />
        : list === 'failed' ? <ErrorState title="Could not load appeals" description="Check your connection and try again." onRetry={() => show(view)} />
          : list.appeals.length === 0 ? <EmptyState plain icon={Inbox} title={view === 'open' ? 'No open appeals' : 'No answered appeals'} />
            : (
              <ul className="appeal-list">
                {list.appeals.map((appeal) => (
                  <li key={appeal.id} className="appeal">
                    <div className="appeal-who">
                      <Avatar name={appeal.name} url={appeal.avatar_url} size={36} className="text-xs" />
                      <div>
                        <h4>{appeal.name}</h4>
                        <p>{appeal.about === 'suspension' ? 'Suspension' : 'Deletion'} · Sent {formatAdminDate(appeal.sent_at)}</p>
                      </div>
                      {appeal.state !== 'open' && <Badge variant={appeal.state === 'resolved' ? 'success' : 'neutral'}>{appeal.state === 'resolved' ? 'Resolved' : 'Declined'}</Badge>}
                    </div>
                    <p className="appeal-text">{appeal.message}</p>
                    <dl className="appeal-facts">
                      {appeal.decided_at ? (
                        <div><dt>Decision</dt><dd>{appeal.about === 'suspension' ? 'Suspended' : 'Deletion scheduled'} {formatAdminDate(appeal.decided_at)}{appeal.decided_by ? ` by ${appeal.decided_by}` : ''}: {appeal.decision_reason}</dd></div>
                      ) : <div><dt>Decision</dt><dd>{appeal.about === 'suspension' ? 'The suspension was lifted.' : 'The deletion was stopped.'}</dd></div>}
                      {appeal.about === 'deletion' && appeal.due_at && (
                        <div><dt>Deletion</dt><dd>{appeal.state === 'open' ? 'On hold until you answer, then at least 7 more days.' : formatAdminDate(appeal.due_at)}</dd></div>
                      )}
                      {appeal.answer && <div><dt>Answer</dt><dd className="appeal-text">{appeal.answer}{appeal.answered_by ? ` (${appeal.answered_by}, ${formatAdminDate(appeal.answered_at)})` : ''}</dd></div>}
                    </dl>
                    {appeal.state === 'open' && (
                      <div className="appeal-actions">
                        <Button type="button" onClick={() => setAnswering(appeal)}>Answer…</Button>
                        <Button type="button" variant="outline" onClick={() => setDeciding({ step: appeal.about === 'suspension' ? 'lift' : 'stop', id: appeal.user_id, name: appeal.name, username: appeal.username })}>
                          {appeal.about === 'suspension' ? 'Lift suspension…' : 'Stop deletion…'}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
      {answering && <AnswerDialog appeal={answering} onClose={() => setAnswering(null)} onDone={done} />}
      {deciding && <MemberAccountDialog target={deciding} onClose={() => setDeciding(null)} onDone={done} />}
    </section>
  )
}

const OUTCOMES = [{ value: 'declined', label: 'Decline' }, { value: 'resolved', label: 'Resolve' }] as const

function AnswerDialog({ appeal, onClose, onDone }: { appeal: Appeal; onClose: () => void; onDone: (title: string, emailed: boolean) => void }) {
  const [state, setState] = useState<'declined' | 'resolved'>('declined')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [busy, start] = useTransition()
  const suspension = appeal.about === 'suspension'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError('')
    start(async () => {
      const outcome = await answerAppeal({ id: appeal.id, state, answer }).catch((): AdminAccountOutcome => ({ ok: false, error: accountErrors.later }))
      if (outcome.ok) onDone(state === 'resolved' ? 'Appeal resolved' : 'Appeal declined', outcome.emailed)
      else setError(outcome.error)
    })
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <form onSubmit={submit} aria-busy={busy || undefined} className="contents">
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">Answer {appeal.name}</DialogTitle>
            <DialogDescription>They get your answer by email. {state === 'declined'
              ? suspension ? 'The account stays suspended.' : 'The deletion goes ahead, at least 7 days from now.'
              : suspension ? 'The account stays suspended until you lift the suspension.' : 'The deletion goes ahead, at least 7 days from now, unless you stop it.'}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <SegmentedControl label="Outcome" options={OUTCOMES} value={state} onValueChange={setState} className="flex w-full" />
            <Field label="Answer" required>
              <Textarea rows={4} maxLength={APPEAL_MAX} disabled={busy} value={answer} onChange={(event) => setAnswer(event.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter error={error || undefined}>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={!answer.trim()}>{busy ? 'Sending…' : 'Send answer'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
