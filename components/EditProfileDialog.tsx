'use client'

import { useState, type FormEvent } from 'react'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { displayNameSchema } from '@/lib/profile'

export type EditableProfile = { display_name: string; avatar_url: string | null }
type SaveProfile = (name: string, photo: File | null | undefined) => Promise<EditableProfile>

async function saveProfile(name: string, photo: File | null | undefined): Promise<EditableProfile> {
  const body = new FormData()
  body.set('display_name', name)
  if (photo) body.set('photo', photo)
  if (photo === null) body.set('remove_photo', 'yes')
  const response = await fetch('/api/profile', { method: 'PATCH', body })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error ?? 'Could not save your profile. Try again.')
  return data
}

export function EditProfileDialog({ profile, onSaved, save = saveProfile }: {
  profile: EditableProfile
  onSaved: (profile: EditableProfile) => void
  save?: SaveProfile
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next) }}>
      <DialogTrigger asChild><Button type="button" variant="outline">Edit profile</Button></DialogTrigger>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Update the name and photo your group sees.</DialogDescription>
        </DialogHeader>
        {open && <ProfileEditor profile={profile} saving={saving} setSaving={setSaving} save={save}
          onSaved={(updated) => { onSaved(updated); setOpen(false) }} />}
      </DialogContent>
    </Dialog>
  )
}

function ProfileEditor({ profile, saving, setSaving, save, onSaved }: {
  profile: EditableProfile
  saving: boolean
  setSaving: (saving: boolean) => void
  save: SaveProfile
  onSaved: (profile: EditableProfile) => void
}) {
  const [name, setName] = useState(profile.display_name)
  // undefined keeps the saved photo, null removes it, and File replaces it.
  const [photo, setPhoto] = useState<File | null>()
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const parsed = displayNameSchema.safeParse(name)
    setSaveError('')
    if (!parsed.success) {
      setNameError('Enter a display name of 1–50 characters.')
      return
    }
    setSaving(true)
    try {
      onSaved(await save(parsed.data, photo))
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save your profile. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit} aria-busy={saving || undefined}>
      <ProfileAvatar name={name} url={photo === null ? null : profile.avatar_url} disabled={saving} onStage={setPhoto} />
      <Field label="Display name" required error={nameError}>
        <Input autoComplete="nickname" name="display_name" required maxLength={50} value={name} disabled={saving}
          onChange={(event) => { setName(event.target.value); setNameError('') }} />
      </Field>
      {saveError && <Alert tone="danger">{saveError}</Alert>}
      <DialogFooter>
        <DialogClose asChild><Button type="button" variant="outline" disabled={saving}>Cancel</Button></DialogClose>
        <Button type="submit" loading={saving}>{saving ? 'Saving changes…' : 'Save changes'}</Button>
      </DialogFooter>
    </form>
  )
}
