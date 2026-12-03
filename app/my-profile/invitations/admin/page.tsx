'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { PageHeader } from '@/components/PageHeader'
import { useToast } from '@/components/ui/toast'
import { Mail, Plus, Ban, Loader2, Copy, Check } from 'lucide-react'

// ---- Types ----

type InvitationStatus = 'pending' | 'used' | 'revoked' | 'expired'

interface Invitation {
  id: string
  email: string
  created_at: string
  expires_at: string
  revoked_at: string | null
  used_at: string | null
  note: string | null
  status: InvitationStatus
}

const STATUS_STYLE: Record<InvitationStatus, string> = {
  pending: 'bg-blue-500/10 text-blue-500',
  used: 'bg-green-500/10 text-green-500',
  revoked: 'bg-red-500/10 text-red-500',
  expired: 'bg-muted text-muted-foreground',
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// ---- Page ----

export default function InvitationsAdminPage() {
  const router = useRouter()
  const { showToast } = useToast()

  // Auth state — real session + app_admins check (same pattern as the
  // secret-badge admin page).
  const [checkingAuth, setCheckingAuth] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)

  // Data
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loading, setLoading] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)

  // Create form
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)

  // One-time reveal of the newest invite link — never recoverable after
  // this response, since only the token's hash is stored (MIG-008).
  const [newLink, setNewLink] = useState<{ email: string; url: string } | null>(null)
  const [copied, setCopied] = useState(false)

  // ---- Auth ----

  useEffect(() => {
    let cancelled = false
    fetch('/api/profile')
      .then((res) => {
        if (res.status === 401) {
          router.push('/auth/login')
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data) => {
        if (cancelled) return
        if (data?.is_admin) {
          setIsAdmin(true)
        } else if (data) {
          router.push('/my-profile')
        }
        setCheckingAuth(false)
      })
      .catch((err) => {
        console.error('Failed to load profile:', err)
        setCheckingAuth(false)
      })
    return () => {
      cancelled = true
    }
  }, [router])

  // ---- Fetch invitations ----

  const fetchInvitations = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/invitations/admin')
      if (res.ok) {
        const json = await res.json()
        setInvitations(json.invitations ?? [])
      }
    } catch (err) {
      console.error('Fetch invitations error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isAdmin) queueMicrotask(() => fetchInvitations())
  }, [isAdmin, fetchInvitations])

  // ---- Create invitation ----

  const createInvitation = async () => {
    if (!email.trim()) return
    setCreating(true)
    try {
      const res = await fetch('/api/invitations/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), note: note.trim() || undefined }),
      })
      const json = await res.json().catch(() => ({ error: 'Unknown error' }))
      if (res.ok) {
        setNewLink({ email: json.invitation.email, url: `${window.location.origin}${json.signupUrl}` })
        setCopied(false)
        setEmail('')
        setNote('')
        showToast({
          title: 'Invitation Created',
          description: `Link generated for ${json.invitation.email}`,
          type: 'success',
          duration: 3000,
        })
        fetchInvitations()
      } else {
        showToast({
          title: 'Error',
          description: json.error || 'Failed to create invitation',
          type: 'error',
          duration: 4000,
        })
      }
    } catch {
      showToast({ title: 'Error', description: 'Network error', type: 'error', duration: 4000 })
    } finally {
      setCreating(false)
    }
  }

  const copyLink = async () => {
    if (!newLink) return
    try {
      await navigator.clipboard.writeText(newLink.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy link:', err)
      showToast({ title: 'Copy Failed', description: 'Failed to copy invite link', type: 'error', duration: 3000 })
    }
  }

  // ---- Revoke invitation ----

  const revokeInvitation = async (invitation: Invitation) => {
    if (!confirm(`Revoke the invitation for ${invitation.email}?`)) return
    setRevokingId(invitation.id)
    try {
      const res = await fetch(`/api/invitations/admin/${invitation.id}`, { method: 'PATCH' })
      if (res.ok) {
        showToast({
          title: 'Revoked',
          description: `Invitation for ${invitation.email} revoked`,
          type: 'success',
          duration: 3000,
        })
        fetchInvitations()
      } else {
        const err = await res.json().catch(() => ({ error: 'Unknown error' }))
        showToast({ title: 'Error', description: err.error || 'Failed to revoke', type: 'error', duration: 4000 })
      }
    } catch {
      showToast({ title: 'Error', description: 'Network error', type: 'error', duration: 4000 })
    } finally {
      setRevokingId(null)
    }
  }

  // ---- Auth screen ----

  if (checkingAuth || !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  const pendingCount = invitations.filter((i) => i.status === 'pending').length

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Invitations"
        titleIcon={<Mail className="w-5 h-5" />}
        subtitle={`${pendingCount} pending`}
        backHref="/my-profile"
        showMyProfile
        showHome
        showLogout
      />

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        {/* ---- Create invitation ---- */}
        <Card>
          <CardContent className="pt-6 space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Plus className="w-5 h-5" />
              Invite a Member
            </h2>

            <div>
              <label className="text-sm font-medium text-foreground">Email</label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="person@example.com"
                onKeyDown={(e) => e.key === 'Enter' && createInvitation()}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-foreground">Note (optional)</label>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Friend of the group"
              />
            </div>
            <Button onClick={createInvitation} disabled={creating || !email.trim()} className="w-full">
              {creating ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Plus className="w-4 h-4 mr-1" />}
              Create Invitation
            </Button>

            {newLink && (
              <div className="p-3 rounded-lg border border-primary/30 bg-primary/5 space-y-2">
                <p className="text-sm font-medium text-foreground">
                  Link for {newLink.email} — shown once, copy it now:
                </p>
                <div className="flex gap-2">
                  <Input readOnly value={newLink.url} className="text-xs font-mono" />
                  <Button variant="outline" size="sm" onClick={copyLink}>
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Send this to {newLink.email}. It can&apos;t be recovered after you leave this page — only its
                  hash is stored.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ---- Existing invitations ---- */}
        <Card>
          <CardContent className="pt-6 space-y-4">
            <h2 className="text-lg font-semibold">Invitations ({invitations.length})</h2>

            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : invitations.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No invitations yet. Create one above.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {invitations.map((inv) => (
                  <div key={inv.id} className="py-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-sm truncate">{inv.email}</p>
                        <span
                          className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded-full font-medium capitalize ${STATUS_STYLE[inv.status]}`}
                        >
                          {inv.status}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Created {formatDate(inv.created_at)} · Expires {formatDate(inv.expires_at)}
                      </p>
                      {inv.note && <p className="text-xs text-muted-foreground/80 italic truncate">{inv.note}</p>}
                    </div>
                    {inv.status === 'pending' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => revokeInvitation(inv)}
                        disabled={revokingId === inv.id}
                        className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20 shrink-0"
                      >
                        {revokingId === inv.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Ban className="w-4 h-4" />
                        )}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
