'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { UsernameField } from '@/components/UsernameField'
import { BIO_MAX, bioLength } from '@/lib/member-profile'
import { memberPath } from '@/lib/entities'

// Settings → Community profile (MAINT-01 and Phase 6A). The owner changes their username and biography here; nobody
// else can. A previous username keeps redirecting to this member and can never be claimed by anyone else.

export function CommunityProfileSettings({ userId, username: savedUsername, bio: savedBio, onSaved }: {
  userId: string
  username: string | null
  bio: string | null
  onSaved: (change: { username?: string; bio?: string | null }) => void
}) {
  const [username, setUsername] = useState(savedUsername ?? '')
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const [usernameBusy, setUsernameBusy] = useState(false)
  const [usernameError, setUsernameError] = useState('')
  const [bio, setBio] = useState(savedBio ?? '')
  const [bioBusy, setBioBusy] = useState(false)
  const [bioError, setBioError] = useState('')
  const [status, setStatus] = useState('')

  const normalized = username.trim().toLowerCase()
  const usernameChanged = normalized !== (savedUsername ?? '')
  const usernameBlocked = !usernameChanged || !normalized || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? '')
  const bioCount = bioLength(bio.trim())
  const bioChanged = (bio.trim() || null) !== (savedBio ?? null)

  const saveUsername = async () => {
    setUsernameError('')
    setStatus('')
    setUsernameBusy(true)
    try {
      const response = await fetch('/api/profile/username', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: normalized }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.username) throw new Error(data.error || 'Could not save your username.')
      setUsername(data.username)
      onSaved({ username: data.username })
      setStatus(savedUsername ? 'Username changed. Your previous profile link still leads to you.' : 'Username saved.')
    } catch (caught) {
      setUsernameError(caught instanceof Error ? caught.message : 'Could not save your username.')
    } finally {
      setUsernameBusy(false)
    }
  }

  const saveBio = async () => {
    setBioError('')
    setStatus('')
    setBioBusy(true)
    try {
      const response = await fetch('/api/profile/bio', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bio: bio.trim() || null }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save your bio.')
      setBio(data.bio ?? '')
      onSaved({ bio: data.bio ?? null })
      setStatus('Bio saved.')
    } catch (caught) {
      setBioError(caught instanceof Error ? caught.message : 'Could not save your bio.')
    } finally {
      setBioBusy(false)
    }
  }

  return (
    <section aria-labelledby="community-profile-heading" className="settings-card settings-community">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="community-profile-heading" className="settings-heading">Community profile</h2>
        <Link href={memberPath({ userId, username: savedUsername })} className="settings-inline-link">
          View profile<ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">Signed-in members see your profile: name, photo, username, bio, shows, statistics and badges. Never your email, tickets or expenses.</p>

      <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (!usernameBlocked) void saveUsername() }}>
        <UsernameField value={username} onChange={setUsername} current={savedUsername} onAvailability={setUsernameStatus}
          disabled={usernameBusy} error={usernameError || undefined} />
        <div className="flex justify-end">
          <Button type="submit" variant="outline" size="sm" disabled={usernameBlocked || usernameBusy} loading={usernameBusy}>
            {usernameBusy ? 'Saving…' : 'Save username'}
          </Button>
        </div>
      </form>

      <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (bioChanged && bioCount <= BIO_MAX) void saveBio() }}>
        <label htmlFor="settings-bio" className="text-sm font-medium">Bio</label>
        <Textarea id="settings-bio" value={bio} onChange={(event) => setBio(event.target.value)} rows={4} className="resize-none"
          aria-describedby="settings-bio-count" aria-invalid={bioCount > BIO_MAX || undefined} disabled={bioBusy}
          placeholder="A line or two about you and the music you like. Plain text." />
        <p id="settings-bio-count" className={`text-xs ${bioCount > BIO_MAX ? 'text-danger' : 'text-muted-foreground'}`}>
          {bioCount} / {BIO_MAX} characters
        </p>
        {bioError && <Alert tone="danger">{bioError}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" variant="outline" size="sm" disabled={!bioChanged || bioCount > BIO_MAX || bioBusy} loading={bioBusy}>
            {bioBusy ? 'Saving…' : 'Save bio'}
          </Button>
        </div>
      </form>
      <p role="status" className={status ? 'text-sm text-muted-foreground' : 'sr-only'}>{status}</p>
    </section>
  )
}
