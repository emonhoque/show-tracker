'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Ban, Check, ChevronDown, Copy, Mail, Plus } from 'lucide-react'
import { AdminColumns, AdminRecordsLoading, AdminWorkspace } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { LegacyMappings } from './LegacyMappings'

const statuses = {
  pending: 'info',
  used: 'success',
  revoked: 'danger',
  expired: 'neutral',
} as const

type InvitationStatus = keyof typeof statuses

interface Invitation {
  id: string
  email: string
  created_at: string
  expires_at: string
  note: string | null
  status: InvitationStatus
}

const dateFormatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' })

export default function InvitationsAdminPage() {
  return (
    <AdminWorkspace title="Invitations" description="Invite members and approve access to their historical show records.">
      <InvitationWorkspace />
    </AdminWorkspace>
  )
}

function InvitationWorkspace() {
  const { showToast } = useToast()
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [newLink, setNewLink] = useState<{ email: string; url: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [revokeTarget, setRevokeTarget] = useState<Invitation | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState('')
  const latestLoad = useRef(0)
  const revokeTrigger = useRef<HTMLButtonElement | null>(null)
  const recordsSearch = useRef<HTMLInputElement>(null)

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
    const request = new AbortController()
    queueMicrotask(() => {
      if (!request.signal.aborted) void fetchInvitations(request.signal)
    })
    return () => request.abort()
  }, [fetchInvitations])

  async function createInvitation() {
    if (creating || !email.trim()) return
    setCreating(true)
    try {
      const response = await fetch('/api/invitations/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), note: note.trim() || undefined }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        showToast({ title: 'Could not create invitation', description: data.error, type: 'error' })
        return
      }
      setNewLink({ email: data.invitation.email, url: window.location.origin + data.signupUrl })
      setCopied(false)
      setEmail('')
      setNote('')
      showToast({ title: 'Invitation created', type: 'success' })
      void fetchInvitations()
    } catch {
      showToast({ title: 'Could not create invitation', description: 'Check your connection and try again.', type: 'error' })
    } finally {
      setCreating(false)
    }
  }

  async function copyLink() {
    if (!newLink) return
    try {
      await navigator.clipboard.writeText(newLink.url)
      setCopied(true)
    } catch {
      showToast({ title: 'Could not copy link', description: 'Select the link to copy it manually.', type: 'error' })
    }
  }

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
      revokeTrigger.current = null
      setRevokeTarget(null)
      showToast({ title: 'Invitation revoked', type: 'success' })
      void fetchInvitations()
    } catch {
      setRevokeError('Could not revoke invitation. Check your connection and try again.')
    } finally {
      setRevoking(false)
    }
  }

  const pendingCount = invitations.filter((invitation) => invitation.status === 'pending').length
  const searchTerm = query.trim().toLowerCase()
  const visibleInvitations = invitations.filter((invitation) =>
    (status === 'all' || invitation.status === status) &&
    (invitation.email.toLowerCase().includes(searchTerm) || invitation.note?.toLowerCase().includes(searchTerm)))

  return (
    <AdminColumns>
      <section aria-labelledby="invite-member" className="min-w-0 rounded-card border border-border bg-card p-4 lg:p-5">
        <h2 id="invite-member" className="text-lg font-bold">Invite a member</h2>
        <p className="mt-1 text-sm text-muted-foreground">Create a single-use signup link for their email address.</p>
        <form className="mt-5 grid gap-4" onSubmit={(event) => {
          event.preventDefault()
          void createInvitation()
        }}>
          <Field label="Email" required>
            <Input type="email" name="email" autoComplete="off" required maxLength={254}
              value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Field label="Note (optional)">
            <Input name="note" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Button type="submit" disabled={!email.trim()} loading={creating} className="w-full">
            {!creating && <Plus aria-hidden="true" />}
            {creating ? 'Creating…' : 'Create invitation'}
          </Button>
        </form>
        {newLink && (
          <div className="mt-5 grid gap-3 border-t border-border pt-4">
            <Alert tone="success">
              <p className="font-bold">Invitation ready</p>
              <p className="[overflow-wrap:anywhere]">Copy the link now and share it with {newLink.email}. It is shown only here.</p>
            </Alert>
            <Field label="Signup link">
              <Input readOnly value={newLink.url} onFocus={(event) => event.target.select()} />
            </Field>
            <Button type="button" variant="outline" onClick={copyLink}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              Copy link
            </Button>
            <span role="status" className={copied ? 'text-sm text-muted-foreground' : 'sr-only'}>
              {copied ? 'Copied to clipboard.' : ''}
            </span>
          </div>
        )}
      </section>

      <section aria-labelledby="invitation-records" className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="invitation-records" className="text-lg font-bold">Invitation history</h2>
          {invitations.length > 0 && <p className="text-sm tabular-nums text-muted-foreground">{pendingCount} pending · {invitations.length} total</p>}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
          <SearchField ref={recordsSearch} label="Search invitations" placeholder="Search emails or notes" value={query} onValueChange={setQuery} />
          <NativeSelect aria-label="Invitation status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="all">All statuses</option>
            <option value="pending">Pending</option>
            <option value="used">Used</option>
            <option value="revoked">Revoked</option>
            <option value="expired">Expired</option>
          </NativeSelect>
        </div>
        <div className="mt-3 grid gap-3" aria-busy={loading}>
          {loadFailed && <ErrorState title="Could not load invitations" onRetry={() => void fetchInvitations()} />}
          {loading && invitations.length === 0 && <AdminRecordsLoading label="Loading invitations" />}
          {!loading && !loadFailed && visibleInvitations.length === 0 && (
            <EmptyState icon={Mail}
              title={invitations.length === 0 ? 'No invitations yet' : 'No matching invitations'}
              description={invitations.length === 0 ? 'Invite a member to start your invitation history.' : 'Try another email, note, or status.'}
              actionLabel={invitations.length ? 'Clear filters' : undefined}
              onAction={() => { setQuery(''); setStatus('all'); recordsSearch.current?.focus() }}
            />
          )}
          {visibleInvitations.length > 0 && (
            <ul className="divide-y divide-border rounded-card border border-border bg-card">
              {visibleInvitations.map((invitation) => (
                <li key={invitation.id} className="p-3 sm:px-4">
                  <div className="grid items-center gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="font-bold [overflow-wrap:anywhere]">{invitation.email}</p>
                        <Badge variant={statuses[invitation.status]} className="capitalize">{invitation.status}</Badge>
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 text-sm tabular-nums text-muted-foreground">
                        <span>Created <time dateTime={invitation.created_at}>{dateFormatter.format(new Date(invitation.created_at))}</time></span>
                        <span>Expires <time dateTime={invitation.expires_at}>{dateFormatter.format(new Date(invitation.expires_at))}</time></span>
                      </p>
                      {invitation.note && <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{invitation.note}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button type="button" variant="outline" size="sm" aria-expanded={expandedId === invitation.id}
                        aria-controls={expandedId === invitation.id ? 'legacy-' + invitation.id : undefined}
                        onClick={() => setExpandedId(expandedId === invitation.id ? null : invitation.id)}>
                        Legacy identities
                        <ChevronDown aria-hidden="true" className={expandedId === invitation.id ? 'rotate-180' : undefined} />
                      </Button>
                      {invitation.status === 'pending' && (
                        <Button type="button" variant="ghost" size="sm" className="text-danger hover:bg-danger/10"
                          aria-label={'Revoke invitation for ' + invitation.email} onClick={(event) => {
                            revokeTrigger.current = event.currentTarget
                            setRevokeError('')
                            setRevokeTarget(invitation)
                          }}>
                          <Ban aria-hidden="true" /> Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                  {expandedId === invitation.id && <LegacyMappings id={invitation.id} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <ConfirmDialog open={Boolean(revokeTarget)} onOpenChange={(open) => { if (!open && !revoking) setRevokeTarget(null) }}
        title="Revoke invitation?" description={<>The signup link for <strong className="[overflow-wrap:anywhere]">{revokeTarget?.email}</strong> will stop working.</>}
        confirmLabel="Revoke invitation" loadingLabel="Revoking…" loading={revoking} error={revokeError} onConfirm={revokeInvitation}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = revokeTrigger.current?.isConnected ? revokeTrigger.current : recordsSearch.current
          target?.focus()
        }}
      />
    </AdminColumns>
  )
}
