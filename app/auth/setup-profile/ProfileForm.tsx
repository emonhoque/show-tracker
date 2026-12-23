'use client'

import { useActionState, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PronounsField } from '@/components/PronounsField'
import { UsernameField } from '@/components/UsernameField'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { pronounsProblem } from '@/lib/member-profile'
import { saveProfile } from './actions'

export function ProfileForm({ displayName, avatarUrl, username: currentUsername, googleAvatarUrl, next }: {
  displayName: string
  /** Set when the member already chose a username; otherwise the form asks for one (MAINT-01). */
  username?: string | null
  avatarUrl: string | null
  googleAvatarUrl: string | null
  next: string
}) {
  const [error, submit, pending] = useActionState(saveProfile, '')
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [name, setName] = useState(displayName)
  const [avatar, setAvatar] = useState(avatarUrl ?? googleAvatarUrl)
  const [keepGoogleAvatar, setKeepGoogleAvatar] = useState(Boolean(googleAvatarUrl))
  const [avatarPending, setAvatarPending] = useState(false)
  const [username, setUsername] = useState('')
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const [pronouns, setPronouns] = useState('')
  const needsUsername = !currentUsername
  const usernameBlocked = needsUsername && (!username.trim() || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? ''))

  return (
    <form action={submit} className="auth-profile" onSubmit={(event) => { if (avatarPending) event.preventDefault(); else onSubmit(event) }}>
      <input type="hidden" name="next" value={next} />
      {keepGoogleAvatar && <input type="hidden" name="keep_google_avatar" value="yes" />}
      <div className="auth-identity">
        <ProfileAvatar name={name} url={avatar} disabled={pending} onPendingChange={setAvatarPending}
          onChange={(url) => {
            setAvatar(url)
            setKeepGoogleAvatar(false)
          }} />
        <Field label="Display name" required>
          <Input name="display_name" value={name} onChange={(event) => setName(event.target.value)}
            autoComplete="nickname" required maxLength={50} />
        </Field>
      </div>
      {needsUsername && (
        <UsernameField required name="username" value={username} onChange={setUsername} onAvailability={setUsernameStatus} disabled={pending} />
      )}
      {/* Optional (V2.1 Task 8): a blank value never blocks setup. */}
      <PronounsField name="pronouns" value={pronouns} onChange={setPronouns} disabled={pending} />
      {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
      <div className="flex justify-end pt-1">
        <Button type="submit" className="w-full sm:w-auto sm:min-w-56" loading={pending} disabled={avatarPending || usernameBlocked || pronounsProblem(pronouns) !== null}>
          {pending ? 'Saving profile…' : 'Save profile and continue'}
          {!pending && <ArrowRight aria-hidden="true" />}
        </Button>
      </div>
    </form>
  )
}
