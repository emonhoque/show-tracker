'use client'

import { useRef, useState, type FormEvent } from 'react'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PronounsField } from '@/components/PronounsField'
import { pronounsSchema } from '@/lib/member-profile'
import { displayNameSchema } from '@/lib/profile'

export type EditableProfile = { display_name: string; avatar_url: string | null; pronouns?: string | null }
/** `pronouns` is the trimmed value to store; null clears it; undefined leaves what is saved alone (V2.1 Task 8). */
type SaveProfile = (name: string, photo: File | null | undefined, pronouns: string | null | undefined) => Promise<EditableProfile>

async function saveProfile(name: string, photo: File | null | undefined, pronouns: string | null | undefined): Promise<EditableProfile> {
  const body = new FormData()
  body.set('display_name', name)
  if (pronouns !== undefined) body.set('pronouns', pronouns ?? '')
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
  const [dirty, setDirty] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)

  const requestClose = () => {
    if (saving) return
    if (dirty) setDiscardOpen(true)
    else setOpen(false)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => {
        if (next) { setDirty(false); setOpen(true) }
        else requestClose()
      }}>
        <DialogTrigger asChild><Button type="button" variant="outline">Edit profile</Button></DialogTrigger>
        <DialogContent
          size="form"
          busy={saving}
          onEscapeKeyDown={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          <DialogHeader>
            <DialogTitle>Edit profile</DialogTitle>
            <DialogDescription>Update the name, photo and pronouns your group sees.</DialogDescription>
          </DialogHeader>
          {open && <ProfileEditor profile={profile} saving={saving} setSaving={setSaving} save={save}
            onDirtyChange={setDirty}
            onCancel={requestClose}
            onSaved={(updated) => { setDirty(false); onSaved(updated); setOpen(false) }} />}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="profile" onDiscard={() => { setDirty(false); setOpen(false) }} />
    </>
  )
}

function ProfileEditor({ profile, saving, setSaving, save, onDirtyChange, onCancel, onSaved }: {
  profile: EditableProfile
  saving: boolean
  setSaving: (saving: boolean) => void
  save: SaveProfile
  onDirtyChange: (dirty: boolean) => void
  onCancel: () => void
  onSaved: (profile: EditableProfile) => void
}) {
  const [name, setName] = useState(profile.display_name)
  // undefined keeps the saved photo, null removes it, and File replaces it.
  const [photo, setPhoto] = useState<File | null>()
  const [pronouns, setPronouns] = useState(profile.pronouns ?? '')
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const pronounsRef = useRef<HTMLInputElement>(null)

  const updateDirty = (nextName: string, nextPhoto: File | null | undefined, nextPronouns: string = pronouns) => {
    onDirtyChange(nextName !== profile.display_name || nextPhoto !== undefined || nextPronouns.trim() !== (profile.pronouns ?? ''))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const parsed = displayNameSchema.safeParse(name)
    setSaveError('')
    if (!parsed.success) {
      setNameError('Enter a display name of 1–50 characters.')
      nameRef.current?.focus()
      return
    }
    const pronounsParsed = pronounsSchema.safeParse(pronouns)
    if (!pronounsParsed.success) {
      pronounsRef.current?.focus()
      return
    }
    setSaving(true)
    try {
      // Only an edited value is sent, so renaming from a stale dialog never erases pronouns another session saved.
      onSaved(await save(parsed.data, photo, pronounsParsed.data === (profile.pronouns ?? null) ? undefined : pronounsParsed.data))
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save your profile. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} aria-busy={saving || undefined}>
      <DialogBody>
        <ProfileAvatar name={name} url={photo === null ? null : profile.avatar_url} disabled={saving}
          onStage={(next) => { setPhoto(next); updateDirty(name, next) }} />
        <Field label="Display name" required error={nameError}>
          <Input ref={nameRef} autoComplete="nickname" name="display_name" required maxLength={50} value={name} disabled={saving}
            onChange={(event) => {
              const next = event.target.value
              setName(next)
              setNameError('')
              updateDirty(next, photo)
            }} />
        </Field>
        <PronounsField ref={pronounsRef} name="pronouns" value={pronouns} disabled={saving}
          description="How you’d like others to refer to you. Anyone who can view your profile can see this. Leave it empty to show nothing."
          onChange={(next) => { setPronouns(next); updateDirty(name, photo, next) }} />
      </DialogBody>
      <DialogFooter error={saveError}>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving}>{saving ? 'Saving changes…' : 'Save changes'}</Button>
      </DialogFooter>
    </form>
  )
}
