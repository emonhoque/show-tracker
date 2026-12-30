'use client'

import { useId, useState, type ReactNode } from 'react'
import { Check, CircleDashed } from 'lucide-react'
import Link from '@/components/PressLink'
import { Avatar } from '@/components/ui/avatar'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Disclosure } from '@/components/ui/disclosure'
import { Field, Switch } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import type { AccessStatus } from '@/app/api/admin/access/route'
import { AccessError, changeAccess, TRY_AGAIN } from '@/components/admin/access'
import { PersonPicker } from '@/components/admin/PersonPicker'
import { formatAdminDate } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'
import { AUDIENCES, audienceChange, audienceText, FEATURE_TEXT, openChecks, reach, type Audience, type FeatureAdmin, type FeatureRequirement } from '@/lib/feature-access'

const LABELS: Record<Audience, string> = { nobody: 'Nobody', selected: 'Selected members', everyone: 'Everyone' }

/** Who has each feature (FT-0407). Nothing changes before it was confirmed, except one member's access, which is one tap and taken back the same way. */
export function FeatureAccess({ status, start, onChanged }: { status: AccessStatus; /** The feature to open first. */ start: string | null; onChanged: () => Promise<void> }) {
  // An address may name a part: then what it belongs to opens too.
  const whole = status.features.find(({ feature }) => feature === start)?.part_of ?? null
  return (
    <>
      <FeatureList status={status} features={status.features.filter((feature) => !feature.part_of)} whole={null} start={whole ?? start} startPart={whole && start} onChanged={onChanged} />
      <section className="grid gap-2" aria-labelledby="access-elsewhere">
        <h3 id="access-elsewhere" className="admin-section-title">Set elsewhere</h3>
        <ul className="access-links">
          <li><Link href="/profile/settings/admin/registration">Who can join</Link></li>
          <li><Link href="/profile/settings/admin/integrations">Apple Music matching and Discord</Link></li>
        </ul>
      </section>
    </>
  )
}

/** Features one below the other, each opened by itself. The parts of a feature are such a list too, inside it. */
function FeatureList({ status, features, whole, start, startPart = null, onChanged }: {
  status: AccessStatus; features: FeatureAdmin[]; /** What they are parts of. */ whole: FeatureAdmin | null; start: string | null; startPart?: string | null; onChanged: () => Promise<void>
}) {
  const [open, setOpen] = useState<string | null>(start)
  return (
    <div className="grid gap-3">
      {features.map((feature) => {
        const parts = status.features.filter(({ part_of }) => part_of === feature.feature)
        return (
          <Disclosure key={feature.feature} as={whole ? 'h5' : 'h3'} title={feature.label} summary={FEATURE_TEXT[feature.feature].about} status={<span className="access-state" data-audience={feature.audience}>{audienceText(feature)}</span>}
            open={open === feature.feature} onOpenChange={(next) => setOpen(next ? feature.feature : null)}>
            <FeaturePanel feature={feature} whole={whole} members={status.members} previews={status.previews} onChanged={onChanged}>
              {parts.length > 0 && (
                <section className="access-parts" aria-labelledby={`access-in-${feature.feature}`}>
                  <h4 id={`access-in-${feature.feature}`} className="admin-section-title">In {feature.label}</h4>
                  <p className="admin-card-lede">Each has its own switch. Nobody has one of them without {feature.label}.</p>
                  {feature.audience !== 'nobody' && parts.every(({ audience }) => audience === 'nobody') && <Alert tone="info">Nothing in {feature.label} is on, so no member sees it.</Alert>}
                  <FeatureList status={status} features={parts} whole={feature} start={startPart} onChanged={onChanged} />
                </section>
              )}
            </FeaturePanel>
          </Disclosure>
        )
      })}
    </div>
  )
}

function FeaturePanel({ feature, whole, members, previews, onChanged, children }: {
  feature: FeatureAdmin; whole: FeatureAdmin | null; members: number; previews: AccessStatus['previews']; onChanged: () => Promise<void>; /** Its parts. */ children?: ReactNode
}) {
  const { showToast } = useToast(), id = useId()
  const [asking, setAsking] = useState<Audience | null>(null)
  const [picking, setPicking] = useState(false)
  const [recording, setRecording] = useState<FeatureRequirement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const text = FEATURE_TEXT[feature.feature], open = openChecks(feature), previewed = (id: string) => (previews as string[]).includes(id), preview = previewed(feature.feature)
  // A part is seen inside what it belongs to, so there must be that to see: on for everyone, or its own preview.
  const seen = !whole || whole.audience === 'everyone' || previewed(whole.feature)
  const run = async (change: object, done: string, description?: string): Promise<boolean> => {
    setBusy(true)
    setError('')
    try {
      await changeAccess(change)
      showToast({ title: done, ...(description && { description }), type: 'success', duration: 5000 })
      await onChanged()
      return true
    } catch (caught) {
      setError(failureText(caught, TRY_AGAIN))
      if (caught instanceof AccessError && caught.stale) await onChanged()
      return false
    } finally { setBusy(false) }
  }
  const reason = (to: Audience): string | null => to === 'nobody' || to === feature.audience ? null
    : open.length ? `Not while a check is open: ${open.map(({ code }) => code).join(', ')}.` : to === 'selected' && !feature.selected.length ? 'Add a member to the list first.' : null
  const says: Record<Audience, string> = {
    nobody: text.off,
    selected: feature.selected.length ? 'Only the members on the list below.' : 'Only members on a list. Nobody is on it yet.',
    everyone: whole ? `Every member who has ${whole.label}.` : feature.feature === 'explore' || feature.feature === 'venue_guides' ? 'Every member.' : 'Every member. Each can hide it for themselves.',
  }
  const change = asking && audienceChange(feature, asking, members, whole)
  const confirm = async () => {
    if (!asking) return
    const went = await run({ change: 'audience', feature: feature.feature, audience: asking, expected: feature.audience }, asking === 'nobody' ? `${feature.label}: off for members` : `${feature.label}: on for ${asking === 'everyone' ? `everyone${whole ? ` with ${whole.label}` : ''}` : 'selected members'}`)
    if (went) setAsking(null)
  }
  return (
    <div className="access-panel">
      <fieldset className="access-choice">
        <legend className="admin-section-title">Available to</legend>
        {AUDIENCES.filter((audience) => audience !== 'selected' || feature.selectable).map((audience) => {
          const why = reason(audience)
          return (
            <label key={audience} data-off={why ? '' : undefined}>
              <input type="radio" name={`${id}-to`} checked={feature.audience === audience} disabled={busy || why !== null} aria-describedby={`${id}-${audience}`}
                onChange={() => { setError(''); setAsking(audience) }} />
              <span>{LABELS[audience]}<small id={`${id}-${audience}`}>{why ?? says[audience]}</small></span>
            </label>
          )
        })}
      </fieldset>
      {whole && feature.audience !== 'nobody' && reach(feature, feature.audience, whole, members) === 0 && <p className="admin-card-lede">{whole.audience === 'nobody' ? `${whole.label} is off for members, so nobody has this now.` : `Nobody chosen here has ${whole.label}, so nobody has this now.`}</p>}
      {feature.changed_at && <p className="admin-card-lede">Changed on {formatAdminDate(feature.changed_at)}{feature.changed_by ? ` by ${feature.changed_by}` : ''}.</p>}

      {feature.selectable && (
        <section className="grid gap-2" aria-labelledby={`${id}-list`}>
          <h4 id={`${id}-list`} className="admin-section-title">Selected members</h4>
          {feature.audience !== 'selected' && feature.selected.length > 0 && <p className="admin-card-lede">The list is kept. It has no effect while {feature.audience === 'everyone' ? 'everyone has it' : 'nobody has it'}.</p>}
          {feature.selected.length > 0 && (
            <IdentityList>
              {feature.selected.map((member) => (
                <IdentityRow key={member.id} thumb={<Avatar name={member.name} url={member.avatar_url} size={36} className="text-xs" />} title={member.name} meta={member.active ? `Since ${formatAdminDate(member.given_at)}` : 'Suspended: has no effect'}
                  actions={<Button type="button" variant="outline" disabled={busy} aria-label={`Remove ${member.name}`} onClick={() => void run({ change: 'member', feature: feature.feature, member: member.id, given: false }, `${member.name} is off the list`, 'Nothing was deleted.')}>Remove</Button>} />
              ))}
            </IdentityList>
          )}
          <div><Button type="button" variant="outline" disabled={busy} onClick={() => { setError(''); setPicking(true) }}>Add a member</Button></div>
        </section>
      )}

      {feature.selectable && feature.audience !== 'everyone' && (
        <IdentityList>
          <IdentityRow title={<span id={`${id}-preview`}>Preview for me</span>} meta={<span id={`${id}-preview-state`}>{!preview ? 'Off. You see the app as members do.' : seen ? 'On. Only you, in this browser.' : `On, but you do not see ${whole!.label} now. Turn on its preview too.`}</span>}
            actions={<Switch checked={preview} aria-disabled={busy} aria-labelledby={`${id}-preview`} aria-describedby={`${id}-preview-state`} className="after:absolute after:-inset-[11px] aria-disabled:cursor-progress aria-disabled:opacity-50"
              onCheckedChange={(on) => { if (!busy) void run({ change: 'preview', feature: feature.feature, on }, on ? 'Preview is on' : 'Preview is off', on ? `In this browser you have ${feature.label}; members do not.` : 'You see the app as members do.') }} />} />
        </IdentityList>
      )}

      {feature.requirements.length > 0 && (
        <section className="grid gap-2" aria-labelledby={`${id}-checks`}>
          <h4 id={`${id}-checks`} className="admin-section-title">Required checks</h4>
          <p className="admin-card-lede">All must have passed before any member can have it.</p>
          <IdentityList>
            {feature.requirements.map((check) => (
              <IdentityRow key={check.code} thumb={<span className="access-check" data-passed={check.passed_at ? '' : undefined} aria-hidden="true">{check.passed_at ? <Check /> : <CircleDashed />}</span>} title={check.sentence}
                meta={check.passed_at ? `${check.code}: passed on ${formatAdminDate(check.passed_at)}${check.passed_by ? `, ${check.passed_by}` : ''}. ${check.note}` : `${check.code}: open${check.note ? `. ${check.note}` : ''}`}
                actions={<Button type="button" variant="outline" disabled={busy} aria-label={`${check.passed_at ? 'Take back' : 'Record as passed'}: ${check.code}`} onClick={() => { setError(''); setRecording(check) }}>{check.passed_at ? 'Take back' : 'Record'}</Button>} />
            ))}
          </IdentityList>
        </section>
      )}
      {children}
      {error && !asking && !picking && !recording && <Alert tone="danger">{error}</Alert>}
      <ul className="access-links">
        {text.page && <li><Link href={text.page.href}>{text.page.label}</Link></li>}
        <li><Link href={`/profile/settings/admin/audit?entity=${feature.audit_id}`}>History of {feature.label}</Link></li>
      </ul>

      {change && (
        <ConfirmDialog open onOpenChange={(next) => { if (!next) { setAsking(null); setError('') } }} title={change.title} description={change.text} confirmLabel={change.confirm} loadingLabel="Saving…"
          tone={asking === 'nobody' ? 'destructive' : 'default'} loading={busy} error={error || undefined} onConfirm={() => void confirm()} />
      )}
      {picking && (
        <PersonPicker title={`Add a member to ${feature.label}`} action="Add" busy={busy} error={error} onClose={() => { setPicking(false); setError('') }}
          description={feature.audience === 'selected' ? 'They have it with their next page.' : 'This prepares the list. It has an effect once the feature is for selected members.'}
          without={(person) => (feature.selected.some(({ id: had }) => had === person.id) ? 'On the list' : null)}
          onPick={(person) => void run({ change: 'member', feature: feature.feature, member: person.id, given: true }, `${person.name} is on the list`, feature.audience === 'selected' ? undefined : 'It has no effect yet.').then((went) => { if (went) setPicking(false) })} />
      )}
      {recording && (
        <RecordCheck check={recording} busy={busy} error={error} onClose={() => { setRecording(null); setError('') }}
          onSave={(note) => void run({ change: 'check', feature: feature.feature, code: recording.code, passed: !recording.passed_at, note }, recording.passed_at ? `${recording.code} is open again` : `${recording.code} is recorded as passed`).then((went) => { if (went) setRecording(null) })} />
      )}
    </div>
  )
}

function RecordCheck({ check, busy, error, onSave, onClose }: { check: FeatureRequirement; busy: boolean; error: string; onSave: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState(''), passed = check.passed_at !== null
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <form className="contents" onSubmit={(event) => { event.preventDefault(); if (note.trim().length >= 3 && !busy) onSave(note.trim()) }}>
          <DialogHeader>
            <DialogTitle>{passed ? `Take back ${check.code}?` : `Record ${check.code} as passed?`}</DialogTitle>
            <DialogDescription>{check.sentence}. {passed ? 'It counts as open again, and no member can have the feature until it has passed.' : 'Only if you did this check yourself.'}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label={passed ? 'What is wrong' : 'What you saw'} required description="It stands in the audit log with your name."><Input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></Field>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={note.trim().length < 3}>{passed ? 'Take back' : 'Record as passed'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
