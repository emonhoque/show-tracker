'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { saveProfile } from './actions'

export function ProfileForm({ displayName, avatarUrl, next }: {
  displayName: string
  avatarUrl: string
  next: string
}) {
  const [error, submit, pending] = useActionState(saveProfile, '')

  return (
    <form action={submit} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Display name" required>
        <Input name="display_name" defaultValue={displayName} autoComplete="nickname" required maxLength={50} />
      </Field>
      <Field label="Avatar URL (optional)">
        <Input name="avatar_url" type="url" defaultValue={avatarUrl} maxLength={2048} />
      </Field>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button className="w-full" disabled={pending}>{pending ? 'Saving…' : 'Save profile'}</Button>
    </form>
  )
}
