'use client'

import { useActionState, useEffect, useState } from 'react'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PronounsField } from '@/components/PronounsField'
import { UsernameField } from '@/components/UsernameField'
import { prepareFirstHome } from '@/components/introduction/load-welcome'
import { DEMO_UI } from '@/lib/demo/presentation'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { automaticInvitationAllowed } from '@/lib/install/client'
import { useInstallEnvironment } from '@/lib/install/use-install'
import { whenIdle } from '@/lib/page-answers'
import { pronounsProblem } from '@/lib/member-profile-rules'
import { suggestUsername } from '@/lib/username'
import { saveProfile } from './actions'
import { NameSharingChoice } from './NameSharingChoice'

export function ProfileForm({ displayName, avatarUrl, username: currentUsername, googleAvatarUrl, sharesName, next }: {
  /** Empty when the account has only the placeholder name. */
  displayName: string
  /** Set when the member already chose a username; otherwise the form asks for one (MAINT-01). */
  username?: string | null
  avatarUrl: string | null
  googleAvatarUrl: string | null
  /** The account's name-sharing choice as it is now. */
  sharesName: boolean
  next: string
}) {
  const [error, submit, pending] = useActionState(saveProfile, '')
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [name, setName] = useState(displayName)
  useEffect(() => whenIdle(prepareFirstHome), [])
  const [avatar, setAvatar] = useState(avatarUrl ?? googleAvatarUrl)
  const [keepGoogleAvatar, setKeepGoogleAvatar] = useState(Boolean(googleAvatarUrl))
  const [avatarPending, setAvatarPending] = useState(false)
  // Follows the name until the member types a username of their own.
  const [typedUsername, setTypedUsername] = useState<string | null>(null)
  const username = typedUsername ?? suggestUsername(name)
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null)
  const [pronouns, setPronouns] = useState('')
  const [pronounsOpen, setPronounsOpen] = useState(false)
  const offersHomeScreen = useInstallEnvironment()?.platform === 'ios' && automaticInvitationAllowed({ demo: DEMO_UI })
  const needsUsername = !currentUsername
  const usernameBlocked = needsUsername && (!username.trim() || ['taken', 'reserved', 'invalid', 'checking'].includes(usernameStatus ?? ''))

  return (
    <form action={submit} className="auth-profile" onSubmit={(event) => { if (avatarPending) event.preventDefault(); else onSubmit(event) }}>
      <input type="hidden" name="next" value={next} />
      {offersHomeScreen && <input type="hidden" name="home_screen" value="yes" />}
      {keepGoogleAvatar && <input type="hidden" name="keep_google_avatar" value="yes" />}
      <div className="auth-identity">
        <ProfileAvatar compact name={name} url={avatar} disabled={pending} onPendingChange={setAvatarPending}
          onChange={(url) => {
            setAvatar(url)
            setKeepGoogleAvatar(false)
          }} />
        <Field label="Display name" required>
          <Input name="display_name" value={name} onChange={(event) => setName(event.target.value)}
            autoComplete="nickname" placeholder="Your name" required maxLength={50} />
        </Field>
      </div>
      {needsUsername && (
        <UsernameField required showsAddress name="username" value={username} onChange={setTypedUsername} onAvailability={setUsernameStatus} disabled={pending} />
      )}
      {/* Optional (V2.1 Task 8): a blank value never blocks setup. A value that needs fixing stays in view. */}
      <details className="auth-more" open={pronounsOpen || pronounsProblem(pronouns) !== null} onToggle={(event) => setPronounsOpen(event.currentTarget.open)}>
        <summary><ChevronRight aria-hidden="true" />Pronouns (optional)</summary>
        <PronounsField name="pronouns" value={pronouns} onChange={setPronouns} disabled={pending} description="Anyone who can view your profile can see it." />
      </details>
      <NameSharingChoice saved={sharesName} disabled={pending} />
      {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
      <Button type="submit" className="w-full" loading={pending} disabled={avatarPending || usernameBlocked || pronounsProblem(pronouns) !== null}>
        {pending ? 'Saving…' : 'Continue'}
        {!pending && <ArrowRight aria-hidden="true" />}
      </Button>
    </form>
  )
}
