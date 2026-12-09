'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Check, ChevronDown, Copy, Mail, MoreHorizontal, Plus, X } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field } from '@/components/ui/form'
import { IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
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
}

export function useInvitationRecords(enabled: boolean) {
  const [invitations, setInvitations] = useState<Invitation[]>([])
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
      if (isCurrent()) setInvitations(data.invitations ?? [])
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
  return { invitations, setInvitations, loading, loadFailed, fetchInvitations, pendingCount }
}

// MAINT-19D: the invitation history is the tab; inviting happens in its own dialog (also opened from the Overview).
// The one-time signup link is shown in the dialog and stays on the page until dismissed, so closing the dialog never
// loses it. Statuses, actions, legacy identity approval and every server check are unchanged.
export function InvitationWorkspace({ records, inviteRequest = 0 }: {
  records: ReturnType<typeof useInvitationRecords>
  /** Increments each time the Overview asks to invite a member. */
  inviteRequest?: number
}) {
  const { invitations, setInvitations, loading, loadFailed, fetchInvitations, pendingCount } = records
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ReadonlySet<InvitationStatus>>(new Set())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)
  const [newLink, setNewLink] = useState<{ email: string; url: string } | null>(null)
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
        <p className="invitation-directory-intro">Each invitation is a single-use signup link for one email address.</p>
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
                        {invitation.note && <span className="invitation-row-note">{invitation.note}</span>}
                      </>
                    )}
                    actions={(
                      <>
                        <Button type="button" variant="outline" aria-expanded={expanded}
                          aria-controls={expanded ? 'legacy-' + invitation.id : undefined}
                          onClick={() => setExpandedId(expanded ? null : invitation.id)}>
                          Legacy identities
                          <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
                        </Button>
                        {/* Rows without the menu keep its space so the Legacy identities buttons line up. */}
                        {invitation.status === 'pending' ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton type="button" variant="outline" label={`More actions for the invitation to ${invitation.email}`}
                                data-invitation-actions={invitation.id}>
                                <MoreHorizontal aria-hidden="true" />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem variant="destructive" onSelect={() => {
                                revokeTrigger.current = document.querySelector<HTMLElement>(`[data-invitation-actions="${invitation.id}"]`)
                                setRevokeError('')
                                setRevokeTarget(invitation)
                              }}>
                                <Ban aria-hidden="true" />Revoke invitation…
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : <span className="invitation-action-spacer" aria-hidden="true" />}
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
        onCreated={(link) => { setNewLink(link); void fetchInvitations() }} />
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

function SignupLinkPanel({ link, onDismiss }: { link: { email: string; url: string }; onDismiss?: () => void }) {
  const { showToast } = useToast()
  const [copied, setCopied] = useState(false)
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch {
      showToast({ title: 'Could not copy link', description: 'Select the link to copy it manually.', type: 'error' })
    }
  }
  return (
    <div className="invitation-link-panel">
      {/* In the dialog (no dismiss) its title and description already say this; only the page panel needs the notice. */}
      {onDismiss && <Alert tone="success">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold">Invitation ready</p>
            <p className="[overflow-wrap:anywhere]">Copy the link now and share it with {link.email}. It is shown only until you dismiss it.</p>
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
      <span role="status" className="sr-only">{copied ? 'Copied to clipboard.' : ''}</span>
    </div>
  )
}

function InviteDialog({ open, onClose, onCreated, returnFocus }: {
  open: boolean
  onClose: () => void
  onCreated: (link: { email: string; url: string }) => void
  returnFocus: () => void
}) {
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<{ email: string; url: string } | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const dirty = !created && Boolean(email.trim() || note.trim())

  const close = () => { setEmail(''); setNote(''); setError(''); setCreated(null); setDiscardOpen(false); onClose() }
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
        body: JSON.stringify({ email: email.trim(), note: note.trim() || undefined }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || 'Could not create the invitation. Try again.')
        return
      }
      const link = { email: data.invitation.email, url: window.location.origin + data.signupUrl }
      setCreated(link)
      onCreated(link)
    } catch {
      setError('Check your connection and try again.')
    } finally {
      setCreating(false)
    }
  }, [creating, email, note, onCreated])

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
            <DialogDescription>{created ? `Share this single-use signup link with ${created.email}.` : 'Create a single-use signup link for their email address.'}</DialogDescription>
          </DialogHeader>
          {created ? (
            <>
              <DialogBody><SignupLinkPanel link={created} /></DialogBody>
              <DialogFooter><Button type="button" onClick={close}>Done</Button></DialogFooter>
            </>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void createInvitation() }}>
              <DialogBody>
                <Field label="Email" required>
                  <Input ref={emailRef} type="email" name="email" autoComplete="off" required maxLength={254}
                    value={email} onChange={(event) => setEmail(event.target.value)} />
                </Field>
                <Field label="Note (optional)">
                  <Input name="note" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
                </Field>
              </DialogBody>
              <DialogFooter error={error}>
                <Button type="button" variant="outline" disabled={creating} onClick={requestClose}>Cancel</Button>
                <Button type="submit" disabled={!email.trim()} loading={creating}>{creating ? 'Creating…' : 'Create invitation'}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="item" extra="The invitation was not created." onDiscard={close} />
    </>
  )
}
