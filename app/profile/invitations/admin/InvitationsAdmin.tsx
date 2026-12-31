'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Check, ChevronDown, Copy, History, Link2, Mail, MoreHorizontal, Plus, Send, X } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CheckboxField, Field } from '@/components/ui/form'
import { IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { useCopy } from '@/lib/hooks/use-copy'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
import {
  allowanceLabel, describeEmailResult, lastEmailLabel, validityLabel, DEFAULT_INVITATION_VALIDITY, INVITATION_VALIDITY_DAYS,
  type EmailAllowance, type EmailOutcomeMessage, type InvitationEmailResult, type InvitationLastEmail,
} from '@/lib/invitation-email'
import { LegacyMappings } from './LegacyMappings'
import '@/components/settings/admin-directory.css'
import './invitations-admin.css'

const statuses = {
  pending: 'info',
  used: 'success',
  revoked: 'danger',
  expired: 'neutral',
} as const

type InvitationStatus = keyof typeof statuses
const STATUS_LABELS: Record<InvitationStatus, string> = { pending: 'Pending', used: 'Used', revoked: 'Revoked', expired: 'Expired' }

/** A short date on screen; the full administrative timestamp for assistive technology and on hover. */
function Stamp({ label, value }: { label: string; value: string }) {
  const full = formatAdminTimestamp(value)
  return (
    <span className="invitation-stamp">
      {label} <time dateTime={value} title={full}>
        <span aria-hidden="true">{formatAdminDate(value)}</span>
        <span className="sr-only">{full}</span>
      </time>
    </span>
  )
}

interface Invitation {
  id: string
  email: string
  created_at: string
  expires_at: string
  note: string | null
  status: InvitationStatus
  /** B-122: the latest email of this invitation, if any. */
  last_email?: InvitationLastEmail | null
}

/** A signup link shown once, with what happened to its email (B-122). */
interface IssuedLink { email: string; url: string; outcome: EmailOutcomeMessage | null }

/** A response from the create or new-link route, turned into what the page shows. */
function issuedLink(data: { invitation?: { email?: string } | null; signupUrl: string; email?: InvitationEmailResult }, fallbackEmail: string): IssuedLink {
  const email = data.invitation?.email ?? fallbackEmail
  return { email, url: window.location.origin + data.signupUrl, outcome: data.email ? describeEmailResult(data.email, email) : null }
}

/** Only pending and expired invitations can get a new link (D-4); used and revoked ones are final. */
const renewable = (status: InvitationStatus) => status === 'pending' || status === 'expired'

export function useInvitationRecords(enabled: boolean) {
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [emailAllowance, setEmailAllowance] = useState<EmailAllowance | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const latestLoad = useRef(0)

  const fetchInvitations = useCallback(async (signal?: AbortSignal) => {
    const load = ++latestLoad.current
    const isCurrent = () => load === latestLoad.current && !signal?.aborted
    setLoading(true)
    setLoadFailed(false)
    try {
      const response = await fetch('/api/invitations/admin', { signal })
      if (!response.ok) throw new Error('Could not load invitations')
      const data = await response.json()
      if (isCurrent()) {
        setInvitations(data.invitations ?? [])
        setEmailAllowance(data.emailAllowance ?? null)
      }
    } catch {
      if (isCurrent()) setLoadFailed(true)
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    const request = new AbortController()
    queueMicrotask(() => {
      if (!request.signal.aborted) void fetchInvitations(request.signal)
    })
    return () => request.abort()
  }, [enabled, fetchInvitations])

  const pendingCount = invitations.filter((invitation) => invitation.status === 'pending').length
  return { invitations, setInvitations, emailAllowance, setEmailAllowance, loading, loadFailed, fetchInvitations, pendingCount }
}

// MAINT-19D: the invitation history is the tab; inviting happens in its own dialog (also opened from the Overview).
// The one-time signup link is shown in the dialog and stays on the page until dismissed, so closing the dialog never
// loses it. Statuses, actions, legacy identity approval and every server check are unchanged.
// B-122: the invitation can be emailed (on by default), and a pending or expired invitation can get a new link, emailed or
// copied. The page says what the email service did with each email, never that it was delivered.
export function InvitationWorkspace({ records, inviteRequest = 0 }: {
  records: ReturnType<typeof useInvitationRecords>
  /** Increments each time the Overview asks to invite a member. */
  inviteRequest?: number
}) {
  const { invitations, setInvitations, emailAllowance, setEmailAllowance, loading, loadFailed, fetchInvitations, pendingCount } = records
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ReadonlySet<InvitationStatus>>(new Set())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)
  const [newLink, setNewLink] = useState<IssuedLink | null>(null)
  const [renewTarget, setRenewTarget] = useState<{ invitation: Invitation; email: boolean } | null>(null)
  const renewTrigger = useRef<HTMLElement | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<Invitation | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState('')
  const revokeTrigger = useRef<HTMLElement | null>(null)
  const recordsSearch = useRef<HTMLInputElement>(null)
  const inviteButton = useRef<HTMLButtonElement>(null)
  const handledRequest = useRef(0)

  useEffect(() => {
    if (inviteRequest <= handledRequest.current) return
    handledRequest.current = inviteRequest
    queueMicrotask(() => setInviting(true))
  }, [inviteRequest])

  async function revokeInvitation() {
    if (!revokeTarget || revoking) return
    setRevoking(true)
    setRevokeError('')
    try {
      const response = await fetch('/api/invitations/admin/' + revokeTarget.id, { method: 'PATCH' })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setRevokeError(data.error || 'Could not revoke invitation. Try again.')
        return
      }
      setInvitations((current) => current.map((invitation) =>
        invitation.id === revokeTarget.id ? { ...invitation, status: 'revoked' } : invitation))
      setRevokeTarget(null)
      showToast({ title: 'Invitation revoked', type: 'success' })
      void fetchInvitations()
    } catch {
      setRevokeError('Could not revoke invitation. Check your connection and try again.')
    } finally {
      setRevoking(false)
    }
  }

  const flip = (value: InvitationStatus) => setStatusFilter((current) => {
    const next = new Set(current)
    if (!next.delete(value)) next.add(value)
    return next
  })
  const clearFilters = () => { setQuery(''); setStatusFilter(new Set()); recordsSearch.current?.focus() }
  const visibleInvitations = useMemo(() => {
    const term = query.trim().toLowerCase()
    return invitations.filter((invitation) =>
      (statusFilter.size === 0 || statusFilter.has(invitation.status)) &&
      (!term || invitation.email.toLowerCase().includes(term) || Boolean(invitation.note?.toLowerCase().includes(term))))
  }, [invitations, query, statusFilter])
  const filtered = Boolean(query.trim()) || statusFilter.size > 0

  return (
    <div className="invitation-directory">
      <div className="invitation-directory-head">
        <div className="invitation-directory-intro">
          <p>Each invitation is a single-use signup link for one email address.</p>
          {allowanceLabel(emailAllowance) && <p className="invitation-allowance">{allowanceLabel(emailAllowance)}</p>}
        </div>
        <Button ref={inviteButton} type="button" onClick={() => setInviting(true)}><Plus aria-hidden="true" />Invite member</Button>
      </div>
      {newLink && <SignupLinkPanel link={newLink} onDismiss={() => { setNewLink(null); inviteButton.current?.focus() }} />}
      <SearchField ref={recordsSearch} label="Search invitations" placeholder="Email or note" value={query} maxLength={254} onValueChange={setQuery} />
      <div className="admin-filter-toolbar">
        <ChipGroup label="Filter by invitation status">
          {(Object.keys(STATUS_LABELS) as InvitationStatus[]).map((value) => (
            <FilterChip key={value} selected={statusFilter.has(value)} onClick={() => flip(value)}>{STATUS_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
      </div>
      {!loading && !loadFailed && invitations.length > 0 && (
        <p className="invitation-directory-count" role="status">
          {visibleInvitations.length === invitations.length
            ? `${invitations.length} ${invitations.length === 1 ? 'invitation' : 'invitations'} · ${pendingCount} pending`
            : `${visibleInvitations.length} of ${invitations.length} invitations`}
        </p>
      )}
      <div aria-busy={loading}>
        {loadFailed && <ErrorState title="Could not load invitations" onRetry={() => void fetchInvitations()} />}
        {loading && invitations.length === 0 && <AdminRecordsLoading label="Loading invitations" />}
        {!loading && !loadFailed && visibleInvitations.length === 0 && (
          <EmptyState icon={Mail}
            title={invitations.length === 0 ? 'No invitations yet' : 'No matching invitations'}
            description={invitations.length === 0 ? 'Invite a member to start your invitation history.' : 'Try another email, note or status.'}
            actionLabel={invitations.length === 0 ? 'Invite member' : filtered ? 'Clear search and filters' : undefined}
            onAction={invitations.length === 0 ? () => setInviting(true) : clearFilters}
          />
        )}
        {visibleInvitations.length > 0 && (
          <ul className="identity-rows admin-directory invitation-list">
            {visibleInvitations.map((invitation) => {
              const expanded = expandedId === invitation.id
              return (
                <li key={invitation.id} className="invitation-item">
                  <IdentityRow as="div"
                    title={invitation.email}
                    meta={(
                      <>
                        <span className="invitation-row-meta">
                          <Badge variant={statuses[invitation.status]}>{STATUS_LABELS[invitation.status]}</Badge>
                          <Stamp label="Created" value={invitation.created_at} />
                          <Stamp label={invitation.status === 'expired' ? 'Expired' : 'Expires'} value={invitation.expires_at} />
                        </span>
                        {invitation.last_email && (
                          <span className="invitation-row-email">
                            <Stamp label={lastEmailLabel(invitation.last_email) ?? ''} value={invitation.last_email.requested_at} />
                          </span>
                        )}
                        {invitation.note && <span className="invitation-row-note">{invitation.note}</span>}
                      </>
                    )}
                    actions={(
                      <>
                        <Button type="button" variant="outline" className="admin-quick" aria-expanded={expanded}
                          aria-label={`Historical records for ${invitation.email}`} aria-controls={expanded ? 'legacy-' + invitation.id : undefined}
                          onClick={() => setExpandedId(expanded ? null : invitation.id)}>
                          Historical records
                          <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
                        </Button>
                        {/* On a phone the menu holds the button too. Beside it, a row with nothing else to offer keeps the menu's space. */}
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton type="button" variant="outline" className={renewable(invitation.status) ? undefined : 'admin-menu-only'}
                                label={`More actions for the invitation to ${invitation.email}`}
                                data-invitation-actions={invitation.id}>
                                <MoreHorizontal aria-hidden="true" />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setExpandedId(expanded ? null : invitation.id)}>
                                <History aria-hidden="true" />{expanded ? 'Hide historical records' : 'Historical records'}
                              </DropdownMenuItem>
                              {renewable(invitation.status) && (<>
                              <DropdownMenuItem onSelect={() => {
                                renewTrigger.current = document.querySelector<HTMLElement>(`[data-invitation-actions="${invitation.id}"]`)
                                setRenewTarget({ invitation, email: true })
                              }}>
                                <Send aria-hidden="true" />Email a new link…
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => {
                                renewTrigger.current = document.querySelector<HTMLElement>(`[data-invitation-actions="${invitation.id}"]`)
                                setRenewTarget({ invitation, email: false })
                              }}>
                                <Link2 aria-hidden="true" />Get a new link to copy…
                              </DropdownMenuItem>
                              <DropdownMenuItem variant="destructive" onSelect={() => {
                                revokeTrigger.current = document.querySelector<HTMLElement>(`[data-invitation-actions="${invitation.id}"]`)
                                setRevokeError('')
                                setRevokeTarget(invitation)
                              }}>
                                <Ban aria-hidden="true" />Revoke invitation…
                              </DropdownMenuItem>
                              </>)}
                            </DropdownMenuContent>
                        </DropdownMenu>
                        {!renewable(invitation.status) && <span className="invitation-action-spacer admin-quick" aria-hidden="true" />}
                      </>
                    )}
                  />
                  {expanded && <LegacyMappings id={invitation.id} />}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <InviteDialog open={inviting} onClose={() => setInviting(false)} returnFocus={() => inviteButton.current?.focus()}
        allowance={emailAllowance}
        onCreated={(link, allowance) => { setNewLink(link); if (allowance) setEmailAllowance(allowance); void fetchInvitations() }} />
      <NewLinkDialog target={renewTarget} onClose={() => setRenewTarget(null)}
        returnFocus={() => (renewTrigger.current?.isConnected ? renewTrigger.current : recordsSearch.current)?.focus()}
        onIssued={(link, allowance) => { setNewLink(link); if (allowance) setEmailAllowance(allowance); void fetchInvitations() }} />
      <ConfirmDialog open={Boolean(revokeTarget)} onOpenChange={(open) => { if (!open && !revoking) setRevokeTarget(null) }}
        title="Revoke invitation?" description={<>The signup link for <strong className="[overflow-wrap:anywhere]">{revokeTarget?.email}</strong> will stop working.</>}
        confirmLabel="Revoke invitation" loadingLabel="Revoking…" loading={revoking} error={revokeError} onConfirm={revokeInvitation}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = revokeTrigger.current?.isConnected ? revokeTrigger.current : recordsSearch.current
          target?.focus()
        }}
      />
    </div>
  )
}

/** What happened to the email, above the link. The link itself is always there to copy (D-2, D-9). */
function EmailOutcome({ outcome }: { outcome: EmailOutcomeMessage }) {
  return (
    <Alert tone={outcome.tone === 'success' ? 'success' : outcome.tone === 'warning' ? 'warning' : 'info'}>
      <div className="min-w-0">
        <p className="font-bold">{outcome.title}</p>
        <p className="[overflow-wrap:anywhere]">{outcome.detail}</p>
      </div>
    </Alert>
  )
}

function SignupLinkPanel({ link, onDismiss }: { link: IssuedLink; onDismiss?: () => void }) {
  const copy = useCopy()
  const [copied, setCopied] = useState(false)
  async function copyLink() {
    if (await copy(link.url, 'Signup link')) setCopied(true)
  }
  return (
    <div className="invitation-link-panel">
      {/* In the dialog (no dismiss) its title and description already say this; only the page panel needs the notice. */}
      {onDismiss && <Alert tone="success">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold">Invitation ready</p>
            <p className="[overflow-wrap:anywhere]">
              {link.outcome ? `${link.outcome.title}. ${link.outcome.detail}` : `Copy the link now and share it with ${link.email}.`} The link is shown only until you dismiss it.
            </p>
          </div>
          {onDismiss && <IconButton type="button" size="icon-sm" label="Dismiss signup link" onClick={onDismiss}><X aria-hidden="true" /></IconButton>}
        </div>
      </Alert>}
      <div className="invitation-link-row">
        <Field label="Signup link" hideLabel>
          <Input readOnly value={link.url} onFocus={(event) => event.target.select()} />
        </Field>
        <Button type="button" variant="outline" onClick={copyLink}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </div>
    </div>
  )
}

function InviteDialog({ open, onClose, onCreated, returnFocus, allowance }: {
  open: boolean
  onClose: () => void
  onCreated: (link: IssuedLink, allowance: EmailAllowance | null) => void
  returnFocus: () => void
  allowance: EmailAllowance | null
}) {
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [validity, setValidity] = useState(DEFAULT_INVITATION_VALIDITY)
  const [sendEmail, setSendEmail] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<IssuedLink | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const dirty = !created && Boolean(email.trim() || note.trim())

  const close = () => { setEmail(''); setNote(''); setValidity(DEFAULT_INVITATION_VALIDITY); setSendEmail(true); setError(''); setCreated(null); setDiscardOpen(false); onClose() }
  const requestClose = () => {
    if (creating) return
    if (dirty) setDiscardOpen(true)
    else close()
  }

  const createInvitation = useCallback(async () => {
    if (creating || !email.trim()) return
    setCreating(true)
    setError('')
    try {
      const response = await fetch('/api/invitations/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), note: note.trim() || undefined, expiresInDays: validity, sendEmail }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(response.status === 409
          ? 'This address already has an open invitation. Find it in the list and choose Email a new link or Get a new link to copy.'
          : data.error || 'Could not create the invitation. Try again.')
        return
      }
      const link = issuedLink(data, email.trim())
      setCreated(link)
      onCreated(link, data.emailAllowance ?? null)
    } catch {
      setError('Check your connection and try again.')
    } finally {
      setCreating(false)
    }
  }, [creating, email, note, validity, sendEmail, onCreated])

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose() }}>
        <DialogContent size="form" busy={creating}
          onOpenAutoFocus={(event) => { event.preventDefault(); emailRef.current?.focus() }}
          onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus() }}
          onEscapeKeyDown={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}>
          <DialogHeader>
            <DialogTitle>{created ? 'Invitation ready' : 'Invite a member'}</DialogTitle>
            <DialogDescription>{created ? `The single-use signup link for ${created.email} is below.` : 'Create a single-use signup link for their email address.'}</DialogDescription>
          </DialogHeader>
          {created ? (
            <>
              <DialogBody>
                {created.outcome && <EmailOutcome outcome={created.outcome} />}
                <SignupLinkPanel link={created} />
              </DialogBody>
              <DialogFooter><Button type="button" onClick={close}>Done</Button></DialogFooter>
            </>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void createInvitation() }}>
              <DialogBody>
                <Field label="Email" required>
                  <Input ref={emailRef} type="email" name="email" autoComplete="off" required maxLength={254}
                    value={email} onChange={(event) => setEmail(event.target.value)} />
                </Field>
                <Field label="Private note (optional)" description="Only administrators see this. It is never included in the email.">
                  <Input name="note" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
                </Field>
                <ValidityField value={validity} onChange={setValidity} />
                <CheckboxField name="sendEmail" label="Email the invitation" checked={sendEmail} onChange={(event) => setSendEmail(event.target.checked)}
                  description={emailHint(allowance)} />
              </DialogBody>
              <DialogFooter error={error}>
                <Button type="button" variant="outline" disabled={creating} onClick={requestClose}>Cancel</Button>
                <Button type="submit" disabled={!email.trim()} loading={creating}>{creating ? 'Creating…' : 'Create invitation'}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={dirty} onOpenChange={setDiscardOpen} subject="item" extra="The invitation was not created." onDiscard={close} />
    </>
  )
}

function emailHint(allowance: EmailAllowance | null): string {
  if (allowance && !allowance.configured) return "Invitation emails aren't set up for this site. You'll get a link to copy."
  if (allowance && allowance.remaining === 0) return "Today's invitation email limit is reached. You'll get a link to copy."
  return 'Sends the signup link to this address from no-reply@edmadoptionclinic.org. You can still copy the link.'
}

function ValidityField({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  return (
    <Field label="Link valid for">
      <NativeSelect name="expiresInDays" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {INVITATION_VALIDITY_DAYS.map((days) => <option key={days} value={days}>{validityLabel(days)}</option>)}
      </NativeSelect>
    </Field>
  )
}

/** B-122 (D-4): a new link for a pending or expired invitation, emailed or to copy. The previous link stops working at once. */
function NewLinkDialog({ target, onClose, onIssued, returnFocus }: {
  target: { invitation: Invitation; email: boolean } | null
  onClose: () => void
  onIssued: (link: IssuedLink, allowance: EmailAllowance | null) => void
  returnFocus: () => void
}) {
  const [validity, setValidity] = useState(DEFAULT_INVITATION_VALIDITY)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [issued, setIssued] = useState<IssuedLink | null>(null)
  const invitation = target?.invitation
  const emailIt = target?.email ?? true

  const close = () => { if (working) return; setValidity(DEFAULT_INVITATION_VALIDITY); setError(''); setIssued(null); onClose() }

  async function issue() {
    if (!invitation || working) return
    setWorking(true)
    setError('')
    try {
      const response = await fetch(`/api/invitations/admin/${invitation.id}/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresInDays: validity, sendEmail: emailIt }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || 'Could not create a new link. Try again.')
        return
      }
      const link = issuedLink(data, invitation.email)
      setIssued(link)
      onIssued(link, data.emailAllowance ?? null)
    } catch {
      setError('Check your connection and try again.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog open={Boolean(target)} onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent size="form" busy={working} onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus() }}>
        <DialogHeader>
          <DialogTitle>{issued ? 'New link ready' : emailIt ? 'Email a new link?' : 'Get a new link?'}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {issued ? `The previous link for ${issued.email} no longer works.`
              : `${emailIt ? `A new signup link will be emailed to ${invitation?.email}.` : `A new signup link for ${invitation?.email} will be shown here to copy. Nothing is emailed.`} The current link stops working right away. The note and the approved names stay with the invitation.`}
          </DialogDescription>
        </DialogHeader>
        {issued ? (
          <>
            <DialogBody>
              {issued.outcome && <EmailOutcome outcome={issued.outcome} />}
              <SignupLinkPanel link={issued} />
            </DialogBody>
            <DialogFooter><Button type="button" onClick={close}>Done</Button></DialogFooter>
          </>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void issue() }}>
            <DialogBody><ValidityField value={validity} onChange={setValidity} /></DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={working} onClick={close}>Cancel</Button>
              <Button type="submit" loading={working}>{working ? 'Creating…' : emailIt ? 'Email new link' : 'Create new link'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
