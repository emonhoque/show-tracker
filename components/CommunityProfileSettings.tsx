'use client'

import { useEffect, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { UsernameField } from '@/components/UsernameField'
import { BIO_MAX, bioLength } from '@/lib/member-profile'

// Settings → Account (MAINT-01, Phase 6A and MAINT-08.3). The owner changes their username and biography here; nobody
// else can. A previous username keeps redirecting to this member and can never be claimed by anyone else.

export function CommunityProfileSettings({ username: savedUsername, bio: savedBio, onSaved, onDirtyChange }: {
  username: string | null
  bio: string | null
  onSaved: (change: { username?: string; bio?: string | null }) => void
  /** Whether either field differs from what is saved. */
  onDirtyChange?: (dirty: boolean) => void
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
  const dirty = usernameChanged || bioChanged

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])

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
    <div className="settings-form">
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
    </div>
  )
}
