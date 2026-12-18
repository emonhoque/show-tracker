'use client'

import { useEffect, useRef, useState } from 'react'
import { AtSign, Pencil, TextQuote } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { UsernameField } from '@/components/UsernameField'
import { BIO_MAX, bioLength } from '@/lib/member-profile'

/** The two Account editors keep independent drafts; opening or saving one never resets the other. */
export function CommunityProfileSettings({ username: savedUsername, bio: savedBio, onSaved, onDirtyChange }: {
  username: string | null
  bio: string | null
  onSaved: (change: { username?: string; bio?: string | null }) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [editingUsername, setEditingUsername] = useState(false)
  const [editingBio, setEditingBio] = useState(false)
  const [username, setUsername] = useState(savedUsername ?? '')
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const [usernameBusy, setUsernameBusy] = useState(false)
  const [usernameError, setUsernameError] = useState('')
  const [bio, setBio] = useState(savedBio ?? '')
  const [bioBusy, setBioBusy] = useState(false)
  const [bioError, setBioError] = useState('')
  const [status, setStatus] = useState('')
  const usernameInput = useRef<HTMLInputElement>(null)
  const bioInput = useRef<HTMLTextAreaElement>(null)
  const usernameEdit = useRef<HTMLButtonElement>(null)
  const bioEdit = useRef<HTMLButtonElement>(null)
  const usernamePending = useRef(false)
  const bioPending = useRef(false)

  const normalized = username.trim().toLowerCase()
  const usernameChanged = normalized !== (savedUsername ?? '')
  const usernameBlocked = !usernameChanged || !normalized || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? '')
  const bioCount = bioLength(bio.trim())
  const bioChanged = (bio.trim() || null) !== (savedBio ?? null)
  const dirty = (editingUsername && usernameChanged) || (editingBio && bioChanged)

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => { if (editingUsername) usernameInput.current?.focus() }, [editingUsername])
  useEffect(() => { if (editingBio) bioInput.current?.focus() }, [editingBio])

  function finish(field: 'username' | 'bio', cancelled = false) {
    const input = field === 'username' ? usernameInput.current : bioInput.current
    const returnFocus = cancelled || input?.closest('form')?.contains(document.activeElement)
    if (field === 'username') setEditingUsername(false)
    else setEditingBio(false)
    // The Edit button replaces the form in the next React commit.
    if (returnFocus) requestAnimationFrame(() => (field === 'username' ? usernameEdit : bioEdit).current?.focus({ preventScroll: true }))
  }

  async function saveUsername() {
    if (usernameBlocked || usernamePending.current) return
    usernamePending.current = true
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
      finish('username')
      setStatus(savedUsername ? 'Username changed. Your previous profile link still leads to you.' : 'Username saved.')
    } catch (caught) {
      setUsernameError(caught instanceof Error ? caught.message : 'Could not save your username.')
    } finally {
      usernamePending.current = false
      setUsernameBusy(false)
    }
  }

  async function saveBio() {
    if (!bioChanged || bioCount > BIO_MAX || bioPending.current) return
    bioPending.current = true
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
      finish('bio')
      setStatus('Bio saved.')
    } catch (caught) {
      setBioError(caught instanceof Error ? caught.message : 'Could not save your bio.')
    } finally {
      bioPending.current = false
      setBioBusy(false)
    }
  }

  return (
    <section className="settings-account-group" aria-labelledby="settings-community-heading">
      <div className="settings-section-head">
        <h3 id="settings-community-heading" className="settings-section-title">Community profile</h3>
        <p className="settings-section-lead">Other members can see this, never your email, tickets or expenses.</p>
      </div>
      <div className="settings-group">
      {editingUsername ? (
        <form className="settings-editor" onSubmit={(event) => { event.preventDefault(); void saveUsername() }}>
          <UsernameField ref={usernameInput} value={username} onChange={setUsername} current={savedUsername} onAvailability={setUsernameStatus}
            disabled={usernameBusy} error={usernameError || undefined} />
          <div className="settings-editor-actions">
            <Button type="button" variant="outline" disabled={usernameBusy} aria-label="Cancel username editing" onClick={() => {
              setUsername(savedUsername ?? ''); setUsernameError(''); setStatus(''); finish('username', true)
            }}>Cancel</Button>
            <Button type="submit" disabled={usernameBlocked || usernameBusy} loading={usernameBusy} aria-label="Save username">
              {usernameBusy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="settings-item">
          <span className="settings-item-icon" aria-hidden="true"><AtSign /></span>
          <div className="settings-item-text">
            <p className="settings-item-label">Username</p>
            <p className="settings-item-value" data-empty={savedUsername ? undefined : ''}>{savedUsername ? `@${savedUsername}` : 'No username added.'}</p>
          </div>
          <Button ref={usernameEdit} type="button" variant="ghost" aria-label="Edit username" onClick={() => {
            setUsername(savedUsername ?? ''); setUsernameError(''); setStatus(''); setEditingUsername(true)
          }}><Pencil aria-hidden="true" />Edit</Button>
        </div>
      )}
      {editingBio ? (
        <form className="settings-editor" onSubmit={(event) => { event.preventDefault(); void saveBio() }}>
          <label htmlFor="settings-bio" className="settings-item-label">Bio</label>
          <Textarea ref={bioInput} id="settings-bio" value={bio} onChange={(event) => setBio(event.target.value)} rows={4}
            aria-describedby="settings-bio-count" aria-invalid={bioCount > BIO_MAX || undefined} disabled={bioBusy}
            placeholder="A line or two about you and the music you like. Plain text." />
          <p id="settings-bio-count" className={`text-xs ${bioCount > BIO_MAX ? 'text-danger' : 'text-muted-foreground'}`}>
            {bioCount} / {BIO_MAX} characters
          </p>
          {bioError && <Alert tone="danger">{bioError}</Alert>}
          <div className="settings-editor-actions">
            <Button type="button" variant="outline" disabled={bioBusy} aria-label="Cancel bio editing" onClick={() => {
              setBio(savedBio ?? ''); setBioError(''); setStatus(''); finish('bio', true)
            }}>Cancel</Button>
            <Button type="submit" disabled={!bioChanged || bioCount > BIO_MAX || bioBusy} loading={bioBusy} aria-label="Save bio">
              {bioBusy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="settings-item">
          <span className="settings-item-icon" aria-hidden="true"><TextQuote /></span>
          <div className="settings-item-text">
            <p className="settings-item-label">Bio</p>
            <p className="settings-item-value whitespace-pre-wrap" data-empty={savedBio ? undefined : ''}>{savedBio || 'No bio added.'}</p>
          </div>
          <Button ref={bioEdit} type="button" variant="ghost" aria-label="Edit bio" onClick={() => {
            setBio(savedBio ?? ''); setBioError(''); setStatus(''); setEditingBio(true)
          }}><Pencil aria-hidden="true" />Edit</Button>
        </div>
      )}
      </div>
      <p role="status" className={status ? 'settings-note' : 'sr-only'}>{status}</p>
    </section>
  )
}
