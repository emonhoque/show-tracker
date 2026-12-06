'use client'

import { useActionState, useId, useState, type ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { UsernameField } from '@/components/UsernameField'
import { saveProfile } from './actions'

export function ProfileForm({ displayName, avatarUrl, username: currentUsername, googleAvatarUrl, next, children }: {
  displayName: string
  /** Set when the member already chose a username; otherwise the form asks for one (MAINT-01). */
  username?: string | null
  avatarUrl: string | null
  googleAvatarUrl: string | null
  next: string
  children: ReactNode
}) {
  const [error, submit, pending] = useActionState(saveProfile, '')
  const [name, setName] = useState(displayName)
  const [avatar, setAvatar] = useState(avatarUrl ?? googleAvatarUrl)
  const [keepGoogleAvatar, setKeepGoogleAvatar] = useState(Boolean(googleAvatarUrl))
  const [avatarPending, setAvatarPending] = useState(false)
  const [username, setUsername] = useState('')
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const needsUsername = !currentUsername
  const usernameBlocked = needsUsername && (!username.trim() || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? ''))
  const formId = useId()

  return (
    <>
      <section className="auth-profile" aria-labelledby="auth-profile-details">
        <h2 id="auth-profile-details" className="text-lg font-extrabold">Profile details</h2>
        <form id={formId} action={submit} className="grid gap-2"
          onSubmit={(event) => { if (avatarPending) event.preventDefault() }}>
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
            <UsernameField name="username" value={username} onChange={setUsername} onAvailability={setUsernameStatus} disabled={pending} />
          )}
          {error && <Alert tone="danger">{error}</Alert>}
        </form>
      </section>
      <section className="auth-appearance" aria-labelledby="appearance-heading">
        {children}
      </section>
      <div className="flex justify-end pt-1">
        <Button form={formId} type="submit" className="w-full sm:w-auto sm:min-w-56" loading={pending} disabled={avatarPending || usernameBlocked}>
          {pending ? 'Saving profile…' : 'Save profile and continue'}
          {!pending && <ArrowRight aria-hidden="true" />}
        </Button>
      </div>
    </>
  )
}
