'use client'

import { useEffect, useRef, useState } from 'react'
import { AtSign, ChevronRight, TextQuote } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { UsernameField } from '@/components/UsernameField'
import { RestoredDraftNotice } from '@/components/settings/RestoredDraftNotice'
import { failureText } from '@/lib/failure-text'
import { BIO_MAX, bioLength } from '@/lib/member-profile-rules'
import { discardSettingsDraft, readSettingsDraft, saveSettingsDraft } from '@/lib/settings-drafts-browser'

const sameUsername = (typed: string, saved: string | null) => typed.trim().toLowerCase() === (saved ?? '')
const sameBio = (typed: string, saved: string | null) => (typed.trim() || null) === (saved ?? null)

/** Text typed into an editor and never saved, put back after a Back/Forward, reload or accidental leave (FT-0263); null when there is none or it equals what is saved. */
function restoredFrom(accountId: string | null | undefined, savedUsername: string | null, savedBio: string | null) {
  const username = readSettingsDraft(accountId, 'username')?.username ?? null
  const bio = readSettingsDraft(accountId, 'bio')?.bio ?? null
  return {
    username: username !== null && !sameUsername(username, savedUsername) ? username : null,
    bio: bio !== null && !sameBio(bio, savedBio) ? bio : null,
  }
}

/**
 * The two Account editors keep independent drafts; opening or saving one never resets the other. Each draft is also kept for a short time in
 * this tab (lib/settings-drafts.ts, keyed by `accountId`) and offered back, with a notice, when Settings is opened again. This component is
 * only mounted once the profile has loaded in the browser (SettingsWorkspace), so reading storage in the initializers cannot disagree with
 * the server render.
 */
export function CommunityProfileSettings({ username: savedUsername, bio: savedBio, accountId, onSaved, onDirtyChange }: {
  username: string | null
  bio: string | null
  accountId?: string | null
  onSaved: (change: { username?: string; bio?: string | null }) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [restored] = useState(() => restoredFrom(accountId, savedUsername, savedBio))
  const [editingUsername, setEditingUsername] = useState(restored.username !== null)
  const [editingBio, setEditingBio] = useState(restored.bio !== null)
  const [usernameRestored, setUsernameRestored] = useState(restored.username !== null)
  const [bioRestored, setBioRestored] = useState(restored.bio !== null)
  const [username, setUsername] = useState(restored.username ?? savedUsername ?? '')
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const [usernameBusy, setUsernameBusy] = useState(false)
  const [usernameError, setUsernameError] = useState('')
  const [bio, setBio] = useState(restored.bio ?? savedBio ?? '')
  const [bioBusy, setBioBusy] = useState(false)
  const [bioError, setBioError] = useState('')
  const [status, setStatus] = useState('')
  const usernameInput = useRef<HTMLInputElement>(null)
  const bioInput = useRef<HTMLTextAreaElement>(null)
  const usernameEdit = useRef<HTMLButtonElement>(null)
  const bioEdit = useRef<HTMLButtonElement>(null)
  const usernamePending = useRef(false)
  const bioPending = useRef(false)
  // A restored editor opens without taking focus: the page has only just loaded and the member did not ask for it.
  const quiet = useRef({ username: restored.username !== null, bio: restored.bio !== null })

  const normalized = username.trim().toLowerCase()
  const usernameChanged = normalized !== (savedUsername ?? '')
  const usernameBlocked = !usernameChanged || !normalized || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? '')
  const bioCount = bioLength(bio.trim())
  const bioChanged = (bio.trim() || null) !== (savedBio ?? null)
  const dirty = (editingUsername && usernameChanged) || (editingBio && bioChanged)

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => {
    if (!editingUsername) return
    if (quiet.current.username) quiet.current.username = false
    else usernameInput.current?.focus()
  }, [editingUsername])
  useEffect(() => {
    if (!editingBio) return
    if (quiet.current.bio) quiet.current.bio = false
    else bioInput.current?.focus()
  }, [editingBio])

  // Each change is kept for recovery; an editor typed back to what is saved has nothing to recover.
  function changeUsername(next: string) {
    setUsername(next)
    if (sameUsername(next, savedUsername)) discardSettingsDraft(accountId, 'username')
    else saveSettingsDraft(accountId, 'username', { username: next })
  }

  function changeBio(next: string) {
    setBio(next)
    if (sameBio(next, savedBio)) discardSettingsDraft(accountId, 'bio')
    else saveSettingsDraft(accountId, 'bio', { bio: next })
  }

  function cancelUsername() {
    setUsername(savedUsername ?? ''); setUsernameError(''); setStatus(''); setUsernameRestored(false)
    discardSettingsDraft(accountId, 'username')
    finish('username', true)
  }

  function cancelBio() {
    setBio(savedBio ?? ''); setBioError(''); setStatus(''); setBioRestored(false)
    discardSettingsDraft(accountId, 'bio')
    finish('bio', true)
  }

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
      discardSettingsDraft(accountId, 'username')
      setUsernameRestored(false)
      onSaved({ username: data.username })
      finish('username')
      setStatus(savedUsername ? 'Username changed. Your previous profile link still leads to you.' : 'Username saved.')
    } catch (caught) {
      setUsernameError(failureText(caught, 'Could not save your username.'))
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
      discardSettingsDraft(accountId, 'bio')
      setBioRestored(false)
      onSaved({ bio: data.bio ?? null })
      finish('bio')
      setStatus('Bio saved.')
    } catch (caught) {
      setBioError(failureText(caught, 'Could not save your bio.'))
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
          {usernameRestored && <RestoredDraftNotice subject="username" onDiscard={cancelUsername} />}
          <UsernameField ref={usernameInput} value={username} onChange={changeUsername} current={savedUsername} onAvailability={setUsernameStatus}
            disabled={usernameBusy} error={usernameError || undefined} />
          <div className="settings-editor-actions">
            <Button type="button" variant="outline" disabled={usernameBusy} aria-label="Cancel username editing" onClick={cancelUsername}>Cancel</Button>
            <Button type="submit" disabled={usernameBlocked || usernameBusy} loading={usernameBusy} aria-label="Save username">
              {usernameBusy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      ) : (
        <button ref={usernameEdit} type="button" className="settings-item settings-item-action" aria-label="Edit username" aria-describedby="settings-username-value" onClick={() => {
          setUsername(savedUsername ?? ''); setUsernameError(''); setStatus(''); setEditingUsername(true)
        }}>
          <span className="settings-item-icon" aria-hidden="true"><AtSign /></span>
          <span className="settings-item-text">
            <span className="settings-item-label">Username</span>
            <span id="settings-username-value" className="settings-item-value" data-empty={savedUsername ? undefined : ''}>{savedUsername ? `@${savedUsername}` : 'No username added.'}</span>
          </span>
          <ChevronRight className="settings-item-chevron" aria-hidden="true" />
        </button>
      )}
      {editingBio ? (
        <form className="settings-editor" onSubmit={(event) => { event.preventDefault(); void saveBio() }}>
          {bioRestored && <RestoredDraftNotice subject="bio" onDiscard={cancelBio} />}
          <label htmlFor="settings-bio" className="settings-item-label">Bio</label>
          <Textarea ref={bioInput} id="settings-bio" value={bio} onChange={(event) => changeBio(event.target.value)} rows={4}
            aria-describedby="settings-bio-count" aria-invalid={bioCount > BIO_MAX || undefined} disabled={bioBusy}
            placeholder="A line or two about you and the music you like. Plain text." />
          <p id="settings-bio-count" className={`text-xs ${bioCount > BIO_MAX ? 'text-danger' : 'text-muted-foreground'}`}>
            {bioCount} / {BIO_MAX} characters
          </p>
          {bioError && <Alert tone="danger">{bioError}</Alert>}
          <div className="settings-editor-actions">
            <Button type="button" variant="outline" disabled={bioBusy} aria-label="Cancel bio editing" onClick={cancelBio}>Cancel</Button>
            <Button type="submit" disabled={!bioChanged || bioCount > BIO_MAX || bioBusy} loading={bioBusy} aria-label="Save bio">
              {bioBusy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      ) : (
        <button ref={bioEdit} type="button" className="settings-item settings-item-action" aria-label="Edit bio" aria-describedby="settings-bio-value" onClick={() => {
          setBio(savedBio ?? ''); setBioError(''); setStatus(''); setEditingBio(true)
        }}>
          <span className="settings-item-icon" aria-hidden="true"><TextQuote /></span>
          <span className="settings-item-text">
            <span className="settings-item-label">Bio</span>
            <span id="settings-bio-value" className="settings-item-value whitespace-pre-wrap" data-empty={savedBio ? undefined : ''}>{savedBio || 'No bio added.'}</span>
          </span>
          <ChevronRight className="settings-item-chevron" aria-hidden="true" />
        </button>
      )}
      </div>
      <p role="status" className={status ? 'settings-note' : 'sr-only'}>{status}</p>
    </section>
  )
}
