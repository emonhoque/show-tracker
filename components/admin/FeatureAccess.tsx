'use client'

import { useState } from 'react'
import { ChevronDown, CircleSlash, CornerDownRight, Eye, Globe, Info, ListChecks, SlidersHorizontal, Users, type LucideIcon } from 'lucide-react'
import Link from '@/components/PressLink'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { AccessStatus } from '@/app/api/admin/access/route'
import { AccessBar } from '@/components/admin/AccessBar'
import { AccessError, changeAccess, TRY_AGAIN } from '@/components/admin/access'
import { FeatureReview } from '@/components/admin/AccessReview'
import { MembersDialog } from '@/components/admin/MembersDialog'
import { formatAdminDate } from '@/lib/admin-time'
import { failureText } from '@/lib/failure-text'
import type { AvailableFeature } from '@/lib/feature-access'
import {
  carryOver, CHOICE_LABEL, CHOICE_TEXT, CHOICES, chosen, FEATURE_GROUPS, FEATURE_TEXT, limitText, listed, problem, reachText, requestOf, stage, stageMembers, stateText,
  type Choice, type Draft, type FeatureAdmin,
} from '@/lib/feature-admin'

const ICONS: Record<Choice, LucideIcon> = { off: CircleSlash, preview: Eye, selected: Users, everyone: Globe }

/**
 * Who has each feature (FT-0407). A row holds the setting, and under the name what the setting cannot say: a part never reaches more members than what it
 * belongs to. Everything is collected first; Save shows what it means for whom, and only the confirmation there changes anything, all of it together.
 */
export function FeatureAccess({ status, draft, onDraft, onReread, about, onAbout }: {
  status: AccessStatus
  draft: Draft
  onDraft: (draft: Draft) => void
  /** Reads what is saved now. Null when it could not be read. */
  onReread: () => Promise<AccessStatus | null>
  /** The feature whose dialog is open, from the address. */
  about: string | null
  onAbout: (feature: AvailableFeature | null) => void
}) {
  const { showToast } = useToast()
  const [setting, setSetting] = useState<Choice | null>(null)
  const [limited, setLimited] = useState(false)
  const [picking, setPicking] = useState<AvailableFeature | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const count = Object.keys(draft).length, wrong = problem(status, draft)
  const featureOf = (id: string | null) => status.features.find(({ feature }) => feature === id) ?? null
  const limitedCount = status.features.filter((feature) => limitText(status, draft, feature)).length
  const onlyLimited = limited && limitedCount > 0
  const shown = (feature: FeatureAdmin) => (!setting || chosen(status, draft, feature) === setting) && (!onlyLimited || limitText(status, draft, feature) !== null)
  const grouped = new Set(FEATURE_GROUPS.flatMap(({ features }) => features))
  const groups = FEATURE_GROUPS.map(({ title, column, features }, index) => {
    const whole = [...features.flatMap((id) => featureOf(id) ?? []), ...(index === FEATURE_GROUPS.length - 1 ? status.features.filter(({ feature, part_of }) => !part_of && !grouped.has(feature)) : [])]
    return { title, column, features: whole.flatMap((feature) => [feature, ...status.features.filter(({ part_of }) => part_of === feature.feature)]).filter(shown) }
  }).filter(({ features }) => features.length > 0)
  const change = (next: Draft) => { setNotice(''); onDraft(next) }
  const choose = (feature: FeatureAdmin, choice: Choice) => { if (choice === 'selected') setPicking(feature.feature); else change(stage(status, draft, feature.feature, { choice })) }

  const save = async () => {
    setBusy(true)
    setNotice('')
    try {
      await changeAccess(requestOf(status, draft, status.revision))
      onDraft({})
      setReviewing(false)
      showToast({ title: count === 1 ? '1 change saved' : `${count} changes saved`, type: 'success', duration: 5000 })
      await onReread()
    } catch (caught) {
      // Refused, or without an answer: what is saved is read again, and the draft stands on that. What went through after all is no change any more.
      setReviewing(false)
      const now = await onReread()
      if (now) onDraft(carryOver(draft, now))
      setNotice(caught instanceof AccessError && caught.stale ? 'Someone else changed feature availability, so nothing was saved. Review the latest settings and save again.' : failureText(caught, TRY_AGAIN))
    } finally { setBusy(false) }
  }
  const menu = (feature: FeatureAdmin) => <AvailabilityMenu status={status} draft={draft} feature={feature} disabled={busy} onChoose={(choice) => choose(feature, choice)} onMembers={() => setPicking(feature.feature)} />
  const opened = featureOf(about), picked = featureOf(picking)

  return (
    <div className="access-features">
      <div className="admin-filter-toolbar">
        <ChipGroup label="Filter by availability setting">
          <FilterChip selected={!setting && !onlyLimited} count={status.features.length} onClick={() => { setSetting(null); setLimited(false) }}>All</FilterChip>
          {CHOICES.map((choice) => <FilterChip key={choice} selected={setting === choice} count={status.features.filter((feature) => chosen(status, draft, feature) === choice).length} onClick={() => setSetting(setting === choice ? null : choice)}>{CHOICE_LABEL[choice]}</FilterChip>)}
        </ChipGroup>
        {limitedCount > 0 && <ChipGroup label="Filter by actual access"><FilterChip selected={onlyLimited} count={limitedCount} icon={<CornerDownRight aria-hidden="true" />} onClick={() => setLimited(!onlyLimited)}>Limited by another feature</FilterChip></ChipGroup>}
      </div>
      {groups.length === 0 ? <EmptyState plain icon={SlidersHorizontal} title="No matching features" actionLabel="Show all" onAction={() => { setSetting(null); setLimited(false) }} /> : (
        <div className="access-columns">
          {([1, 2] as const).map((column) => {
            const own = groups.filter((group) => group.column === column)
            return own.length > 0 && <div key={column}>{own.map(({ title, features }) => (
              <section key={title} className="access-group" aria-label={title}>
                <h3>{title}</h3>
                <ul>
                  {features.map((feature) => {
                    const limit = limitText(status, draft, feature), whole = featureOf(feature.part_of), under = whole !== null && features.includes(whole)
                    return (
                      <li key={feature.feature} className="access-row" data-part={under ? '' : undefined}>
                        <button type="button" className="access-name" aria-haspopup="dialog" onClick={() => onAbout(feature.feature)}>
                          <span>{feature.label}<Info aria-hidden="true" /></span>
                          {(limit || (whole && !under)) && <small>{[whole && !under && `Part of ${whole.label}`, limit].filter(Boolean).join('. ')}</small>}
                        </button>
                        {draft[feature.feature] && <span className="access-was"><span className="sr-only">Unsaved, was </span><s>{stateText(status, {}, feature)}</s></span>}
                        {menu(feature)}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}</div>
          })}
        </div>
      )}
      {(count > 0 || notice) && (
        <AccessBar text={count === 0 ? 'No unsaved changes' : count === 1 ? '1 unsaved change' : `${count} unsaved changes`} note={wrong ?? notice} blocked={count === 0 || wrong !== null} busy={busy}
          onDiscard={() => change({})} onSave={() => { setNotice(''); setReviewing(true) }} />
      )}

      {opened && <AboutFeature status={status} draft={draft} feature={opened} menu={menu(opened)} onAbout={onAbout} />}
      {picked && (
        <MembersDialog key={picked.feature} label={picked.label} note={picked.part_of ? `Members also need access to ${featureOf(picked.part_of)?.label}.` : undefined} selected={listed(draft, picked)}
          onClose={() => setPicking(null)} onDone={(people) => { change(stageMembers(status, draft, picked.feature, people)); setPicking(null) }} />
      )}
      {reviewing && count > 0 && <FeatureReview status={status} draft={draft} busy={busy} onCancel={() => setReviewing(false)} onConfirm={() => void save()} />}
    </div>
  )
}

/** The setting of one feature, and the menu that changes it. It can always be changed, also while something else keeps the feature from members. */
function AvailabilityMenu({ status, draft, feature, disabled, onChoose, onMembers }: { status: AccessStatus; draft: Draft; feature: FeatureAdmin; disabled: boolean; onChoose: (choice: Choice) => void; onMembers: () => void }) {
  const choice = chosen(status, draft, feature), Icon = ICONS[choice], text = stateText(status, draft, feature), limit = limitText(status, draft, feature)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant={choice === 'everyone' ? 'ghost' : 'secondary'} className="access-state" data-changed={draft[feature.feature] ? '' : undefined} disabled={disabled}
          aria-label={`${feature.label}: ${text}${draft[feature.feature] ? ', unsaved' : ''}`}>
          <Icon aria-hidden="true" />{text}<ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="access-menu">
        {limit && <DropdownMenuLabel className="access-menu-note">{limit}. This setting is kept either way.</DropdownMenuLabel>}
        <DropdownMenuRadioGroup value={choice}>
          {CHOICES.filter((one) => feature.selectable || one === 'off' || one === 'everyone').map((one) => (
            <DropdownMenuRadioItem key={one} value={one} onSelect={() => onChoose(one)}><span>{CHOICE_LABEL[one]}<small>{CHOICE_TEXT[one]}</small></span></DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {choice === 'selected' && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={onMembers}><ListChecks aria-hidden="true" />Edit members ({listed(draft, feature).length})</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AboutFeature({ status, draft, feature, menu, onAbout }: { status: AccessStatus; draft: Draft; feature: FeatureAdmin; menu: React.ReactNode; onAbout: (feature: AvailableFeature | null) => void }) {
  const text = FEATURE_TEXT[feature.feature], whole = status.features.find((one) => one.feature === feature.part_of), limit = limitText(status, draft, feature)
  const chosenOnes = chosen(status, draft, feature) === 'selected' ? listed(draft, feature) : []
  const off = [text.kept, ...(text.stops ?? [])]
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onAbout(null) }}>
      <DialogContent size="complex" onOpenAutoFocus={focusDialogTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{feature.label}</DialogTitle>
          <DialogDescription>{text.about}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="access-about">
            <dl className="access-facts">
              <div><dt>Availability</dt><dd>{menu}</dd></div>
              {chosenOnes.length > 0 && <div><dt>Selected members</dt><dd className="access-faces">{chosenOnes.slice(0, 5).map((one) => <Avatar key={one.id} name={one.name} url={one.avatar_url} size={24} className="text-[0.625rem]" />)}<span>{chosenOnes.length > 5 ? `and ${chosenOnes.length - 5} more` : chosenOnes.map(({ name }) => name).join(', ')}</span></dd></div>}
              <div><dt>{draft[feature.feature] || (whole && draft[whole.feature]) ? 'Access after saving' : 'Who has access'}</dt><dd>{reachText(status, draft, feature)}{limit && <small>{limit}</small>}</dd></div>
              {whole && <div><dt>Part of</dt><dd><Button type="button" variant="link" onClick={() => onAbout(whole.feature)}>{whole.label}</Button></dd></div>}
              {feature.changed_at && <div><dt>Last changed</dt><dd>{formatAdminDate(feature.changed_at)}{feature.changed_by && ` by ${feature.changed_by}`}</dd></div>}
            </dl>
            <section>
              <h3>When turned off</h3>
              <ul className="admin-samples">{off.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button asChild variant="ghost"><Link href={`/profile/settings/admin/audit?entity=${feature.audit_id}`}>Change history</Link></Button>
          {text.page && <Button asChild variant="outline"><Link href={text.page.href}>{text.page.label}</Link></Button>}
          <Button type="button" onClick={() => onAbout(null)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
