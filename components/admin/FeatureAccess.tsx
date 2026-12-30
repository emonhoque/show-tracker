'use client'

import { useId, useState, type ReactNode } from 'react'
import { Check, CircleDashed } from 'lucide-react'
import Link from '@/components/PressLink'
import { Avatar } from '@/components/ui/avatar'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Disclosure } from '@/components/ui/disclosure'
import { Field } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import type { AccessStatus } from '@/app/api/admin/access/route'
import { AccessError, changeAccess, TRY_AGAIN } from '@/components/admin/access'
import { FeatureReview } from '@/components/admin/FeatureReview'
import { PersonPicker } from '@/components/admin/PersonPicker'
import { formatAdminDate } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'
import { audienceWords } from '@/lib/feature-access'
import {
  audienceOf, carryOver, CHOICE_LABEL, CHOICES, chosen, FEATURE_GROUPS, FEATURE_TEXT, listed, openChecks, problem, reachText, requestOf, stage, stagedOf, stageMember,
  type Choice, type Draft, type FeatureAdmin, type FeatureRequirement,
} from '@/lib/feature-admin'
import { FEATURE_IDS } from '@/lib/features'

interface Shared {
  status: AccessStatus
  draft: Draft
  onDraft: (draft: Draft) => void
  /** Reads what is saved now. Null when it could not be read. */
  onReread: () => Promise<AccessStatus | null>
}

/**
 * Who has each feature (FT-0407). Everything here is collected first: the bar says how much is not saved, Save shows what it means for whom, and only
 * the confirmation there changes anything, all of it together. A required check is recorded by itself, with a note, and lets nobody in.
 */
export function FeatureAccess({ start, ...shared }: Shared & { /** The feature to open first. */ start: string | null }) {
  const { status, draft, onDraft, onReread } = shared
  const { showToast } = useToast()
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  // An address may name a part: then what it belongs to opens too.
  const whole = status.features.find(({ feature }) => feature === start)?.part_of ?? null
  const grouped = new Set(FEATURE_GROUPS.flatMap(({ features }) => features))
  const groups = FEATURE_GROUPS.map(({ title, features }, index) => ({
    title, features: [
      ...features.flatMap((id) => status.features.filter(({ feature }) => feature === id)),
      ...(index === FEATURE_GROUPS.length - 1 ? status.features.filter(({ feature, part_of }) => !part_of && !grouped.has(feature)) : []),
    ],
  })).filter(({ features }) => features.length > 0)
  const count = Object.keys(draft).length, wrong = problem(status, draft)

  const save = async () => {
    setBusy(true)
    setNotice('')
    try {
      await changeAccess(requestOf(status, draft, status.revision))
      onDraft({})
      setReviewing(false)
      showToast({ title: count === 1 ? 'The change is saved' : `${count} changes are saved`, description: 'It holds from now on. Pages that are open follow with the next one.', type: 'success', duration: 6000 })
      await onReread()
    } catch (caught) {
      // Refused, or without an answer: what is saved is read again, and the draft stands on that. What went through after all is no change any more.
      setReviewing(false)
      const now = await onReread()
      if (now) onDraft(carryOver(draft, now))
      setNotice(caught instanceof AccessError && caught.stale
        ? 'Somebody else changed feature availability meanwhile, so nothing of yours was saved. Your changes are still here, on top of the newest state. Look at them again before you save.'
        : `${failureText(caught, TRY_AGAIN)} Below is what is saved now, and what is not.`)
    } finally { setBusy(false) }
  }

  return (
    <div className="access-features">
      <p className="admin-card-lede">Turning a feature off stops it for members at once: its pages, its requests and what runs for it in the background. Nothing anybody saved is deleted.</p>
      {groups.map(({ title, features }, index) => (
        <section key={title} className="grid gap-2" aria-labelledby={`access-group-${index}`}>
          <h3 id={`access-group-${index}`} className="admin-section-title">{title}</h3>
          <FeatureList {...shared} busy={busy} features={features} whole={null} start={whole ?? start} startPart={whole && start} />
        </section>
      ))}
      <section className="grid gap-2" aria-labelledby="access-elsewhere">
        <h3 id="access-elsewhere" className="admin-section-title">Set elsewhere</h3>
        <ul className="access-links">
          <li><Link href="/profile/settings/admin/registration">Who can join</Link></li>
          <li><Link href="/profile/settings/admin/integrations">Apple Music matching and Discord</Link></li>
        </ul>
      </section>
      {notice && <Alert tone="warning">{notice}</Alert>}
      <div className="access-bar" data-shown={count > 0 ? '' : undefined}>
        <p role="status">{count === 0 ? '' : <><strong>{count === 1 ? '1 change is not saved' : `${count} changes are not saved`}</strong>{wrong && <span>{wrong}</span>}</>}</p>
        {count > 0 && (
          <div className="access-bar-actions">
            <Button type="button" variant="outline" disabled={busy} onClick={() => { onDraft({}); setNotice('') }}>Discard</Button>
            <Button type="button" disabled={busy || wrong !== null} aria-haspopup="dialog" onClick={() => { setNotice(''); setReviewing(true) }}>Save</Button>
          </div>
        )}
      </div>
      {reviewing && count > 0 && <FeatureReview status={status} draft={draft} busy={busy} onCancel={() => setReviewing(false)} onConfirm={() => void save()} />}
    </div>
  )
}

/** Features one below the other, each opened by itself. The parts of a feature are such a list too, inside it. */
function FeatureList({ features, whole, start, startPart = null, ...shared }: Shared & {
  busy: boolean; features: readonly FeatureAdmin[]; /** What they are parts of. */ whole: FeatureAdmin | null; start: string | null; startPart?: string | null
}) {
  const [open, setOpen] = useState<string | null>(start)
  const { status, draft } = shared
  return (
    <div className="grid gap-3">
      {features.map((feature) => {
        const parts = status.features.filter(({ part_of }) => part_of === feature.feature), choice = chosen(status, draft, feature)
        const changed = Boolean(draft[feature.feature]) || parts.some((part) => draft[part.feature])
        return (
          <Disclosure key={feature.feature} as={whole ? 'h6' : 'h4'} title={feature.label} summary={FEATURE_TEXT[feature.feature].about}
            status={<span className="access-state" data-audience={audienceOf(choice)}>
              {changed && <Badge variant="warning">Not saved</Badge>}
              <span>{choice === 'preview' ? CHOICE_LABEL.preview : audienceWords({ audience: audienceOf(choice), selected: listed(draft, feature).length }, whole?.label)}</span>
            </span>}
            open={open === feature.feature} onOpenChange={(next) => setOpen(next ? feature.feature : null)}>
            <FeaturePanel {...shared} feature={feature} whole={whole}>
              {parts.length > 0 && (
                <section className="access-parts" aria-labelledby={`access-in-${feature.feature}`}>
                  <h5 id={`access-in-${feature.feature}`} className="admin-section-title">In {feature.label}</h5>
                  <p className="admin-card-lede">Each keeps its own setting. Nobody has one of them without {feature.label}.</p>
                  {feature.feature === 'studio' && audienceOf(choice) !== 'nobody' && parts.every((part) => audienceOf(chosen(status, draft, part)) === 'nobody') && <Alert tone="info">Nothing in {feature.label} is on, so no member sees it.</Alert>}
                  <FeatureList {...shared} features={parts} whole={feature} start={startPart} />
                </section>
              )}
            </FeaturePanel>
          </Disclosure>
        )
      })}
    </div>
  )
}

function FeaturePanel({ status, draft, onDraft, onReread, busy: saving, feature, whole, children }: Shared & {
  busy: boolean; feature: FeatureAdmin; whole: FeatureAdmin | null; /** Its parts. */ children?: ReactNode
}) {
  const { showToast } = useToast(), id = useId()
  const [picking, setPicking] = useState(false)
  const [recording, setRecording] = useState<FeatureRequirement | null>(null)
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [error, setError] = useState('')
  const text = FEATURE_TEXT[feature.feature], open = openChecks(feature), choice = chosen(status, draft, feature), members = listed(draft, feature), staged = stagedOf(draft, feature.feature)
  const busy = saving || recordingBusy, Heading = whole ? 'h6' : 'h5'
  const reason = (to: Choice): string | null => (audienceOf(to) === 'nobody' || audienceOf(to) === feature.audience || !open.length ? null : `Not while a check is open: ${open.map(({ code }) => code).join(', ')}.`)
  const says: Record<Choice, string> = {
    off: text.off,
    preview: `You alone, on every device you are signed in on. No member has it.${whole && chosen(status, draft, whole) === 'off' ? ` ${whole.label} comes along.` : ''}`,
    selected: 'Only the members on the list below.',
    everyone: whole ? `Every member who has ${whole.label}.` : `Every member.${(FEATURE_IDS as string[]).includes(feature.feature) ? ' Each can hide it for themselves.' : ''}`,
  }
  const record = async (check: FeatureRequirement, note: string) => {
    setRecordingBusy(true)
    setError('')
    try {
      await changeAccess({ change: 'check', feature: feature.feature, code: check.code, passed: !check.passed_at, note })
      showToast({ title: check.passed_at ? `${check.code} is open again` : `${check.code} is recorded as passed`, type: 'success', duration: 5000 })
      const now = await onReread()
      if (now) onDraft(carryOver(draft, now))
      setRecording(null)
    } catch (caught) { setError(failureText(caught, TRY_AGAIN)) } finally { setRecordingBusy(false) }
  }
  return (
    <div className="access-panel">
      <fieldset className="access-choice">
        <legend className="admin-section-title">Available to</legend>
        {CHOICES.filter((one) => feature.selectable || one === 'off' || one === 'everyone').map((one) => {
          const why = reason(one)
          return (
            <label key={one} data-off={why ? '' : undefined}>
              <input type="radio" name={`${id}-to`} checked={choice === one} disabled={busy || why !== null} aria-describedby={`${id}-${one}`}
                onChange={() => onDraft(stage(status, draft, feature.feature, { choice: one }))} />
              <span>{CHOICE_LABEL[one]}<small id={`${id}-${one}`}>{why ?? says[one]}</small></span>
            </label>
          )
        })}
      </fieldset>
      <p className="admin-card-lede">{draft[feature.feature] ? 'Once saved: ' : ''}{reachText(status, draft, feature)}{feature.changed_at && ` Last changed on ${formatAdminDate(feature.changed_at)}${feature.changed_by ? ` by ${feature.changed_by}` : ''}.`}</p>

      {feature.selectable && (
        <section className="grid gap-2" aria-labelledby={`${id}-list`}>
          <Heading id={`${id}-list`} className="admin-section-title">Selected members</Heading>
          {choice !== 'selected' && members.length > 0 && <p className="admin-card-lede">The list is kept. It has no effect while {choice === 'everyone' ? 'everyone has it' : 'nobody has it'}.</p>}
          {feature.selected.length + staged.add.length > 0 && (
            <IdentityList>
              {[...feature.selected, ...staged.add].map((member) => {
                const removed = staged.remove.includes(member.id), added = !('given_at' in member)
                return (
                  <IdentityRow key={member.id} thumb={<Avatar name={member.name} url={member.avatar_url} size={36} className="text-xs" />} title={member.name}
                    meta={<>{(removed || added) && <Badge variant="warning">Not saved</Badge>} {removed ? 'Comes off the list' : !member.active ? 'Suspended: has no effect' : added ? 'Comes on the list' : `Since ${formatAdminDate((member as FeatureAdmin['selected'][number]).given_at)}`}</>}
                    actions={<Button type="button" variant="outline" disabled={busy} aria-label={removed ? `Keep ${member.name}` : `Remove ${member.name}`}
                      onClick={() => onDraft(stageMember(status, draft, feature.feature, member, removed))}>{removed ? 'Keep' : 'Remove'}</Button>} />
                )
              })}
            </IdentityList>
          )}
          <div><Button type="button" variant="outline" disabled={busy} onClick={() => setPicking(true)}>Add a member</Button></div>
        </section>
      )}

      {feature.requirements.length > 0 && (
        <section className="grid gap-2" aria-labelledby={`${id}-checks`}>
          <Heading id={`${id}-checks`} className="admin-section-title">Required checks</Heading>
          <p className="admin-card-lede">All must have passed before any member can have it. Each is recorded at once, by itself.</p>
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
      <ul className="access-links">
        {text.page && <li><Link href={text.page.href}>{text.page.label}</Link></li>}
        <li><Link href={`/profile/settings/admin/audit?entity=${feature.audit_id}`}>History of {feature.label}</Link></li>
      </ul>

      {picking && (
        <PersonPicker title={`Add a member to ${feature.label}`} action="Add" onClose={() => setPicking(false)}
          description={choice === 'selected' ? 'They have it once you saved and confirmed.' : 'This prepares the list. It has an effect once the feature is for selected members.'}
          without={(person) => (members.some((member) => member.id === person.id) ? 'On the list' : null)}
          onPick={(person) => { onDraft(stageMember(status, draft, feature.feature, person, true)); setPicking(false) }} />
      )}
      {recording && <RecordCheck check={recording} busy={busy} error={error} onClose={() => { setRecording(null); setError('') }} onSave={(note) => void record(recording, note)} />}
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
