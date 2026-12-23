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
import { RestoredDraftNotice } from '@/components/settings/RestoredDraftNotice'
import { failureText } from '@/lib/failure-text'
import { pronounsSchema } from '@/lib/member-profile'
import { displayNameSchema } from '@/lib/profile'
import { discardSettingsDraft, readSettingsDraft, saveSettingsDraft } from '@/lib/settings-drafts-browser'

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

type ProfileDraft = { displayName: string; pronouns: string }

const sameProfile = (profile: EditableProfile, name: string, pronouns: string) => name === profile.display_name && pronouns.trim() === (profile.pronouns ?? '')

/** Name and pronouns typed and never saved (FT-0263), or null when there are none or they equal what is saved. A staged photo is never kept. */
function restoredProfile(accountId: string | null | undefined, profile: EditableProfile): ProfileDraft | null {
  const draft = readSettingsDraft(accountId, 'profile')
  return draft && !sameProfile(profile, draft.displayName, draft.pronouns) ? draft : null
}

/**
 * `accountId` turns on temporary recovery of the typed name and pronouns (lib/settings-drafts.ts): after a Back/Forward, reload or accidental
 * leave the dialog is offered again with a notice, and every save, discard or sign-out removes the draft. Without it nothing is kept.
 * Mounted only after the profile has loaded in the browser, so reading storage in the initializer cannot disagree with the server render.
 */
export function EditProfileDialog({ profile, accountId, onSaved, save = saveProfile }: {
  profile: EditableProfile
  accountId?: string | null
  onSaved: (profile: EditableProfile) => void
  save?: SaveProfile
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [restored, setRestored] = useState(() => restoredProfile(accountId, profile))

  const requestClose = () => {
    if (saving) return
    if (dirty) setDiscardOpen(true)
    else { setOpen(false); setRestored(null) } // nothing unsaved is left: a draft typed back to the saved values was already removed
  }
  const forget = () => { discardSettingsDraft(accountId, 'profile'); setRestored(null) }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => {
        if (next) { setDirty(restored !== null); setOpen(true) }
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
          {open && <ProfileEditor profile={profile} accountId={accountId} initial={restored} saving={saving} setSaving={setSaving} save={save}
            onDirtyChange={setDirty}
            onCancel={requestClose}
            onSaved={(updated) => { setDirty(false); forget(); onSaved(updated); setOpen(false) }} />}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="profile" onDiscard={() => { setDirty(false); forget(); setOpen(false) }} />
      {restored && !open && (
        // The dialog is not reopened by itself: a modal that appears on its own would take focus from a page that has only just loaded.
        <RestoredDraftNotice subject="profile" onDiscard={forget} onContinue={() => { setDirty(true); setOpen(true) }} />
      )}
    </>
  )
}

function ProfileEditor({ profile, accountId, initial, saving, setSaving, save, onDirtyChange, onCancel, onSaved }: {
  profile: EditableProfile
  accountId?: string | null
  /** Restored, unsaved text to start from (FT-0263), or null. */
  initial: ProfileDraft | null
  saving: boolean
  setSaving: (saving: boolean) => void
  save: SaveProfile
  onDirtyChange: (dirty: boolean) => void
  onCancel: () => void
  onSaved: (profile: EditableProfile) => void
}) {
  const [name, setName] = useState(initial?.displayName ?? profile.display_name)
  // undefined keeps the saved photo, null removes it, and File replaces it.
  const [photo, setPhoto] = useState<File | null>()
  const [pronouns, setPronouns] = useState(initial?.pronouns ?? profile.pronouns ?? '')
  const [restored, setRestored] = useState(initial !== null)
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const pronounsRef = useRef<HTMLInputElement>(null)

  const updateDirty = (nextName: string, nextPhoto: File | null | undefined, nextPronouns: string = pronouns) => {
    onDirtyChange(nextName !== profile.display_name || nextPhoto !== undefined || nextPronouns.trim() !== (profile.pronouns ?? ''))
  }

  // Typed text is kept for recovery; typed back to what is saved, there is nothing to recover. A staged photo is never kept.
  const keep = (nextName: string, nextPronouns: string) => {
    if (sameProfile(profile, nextName, nextPronouns)) discardSettingsDraft(accountId, 'profile')
    else saveSettingsDraft(accountId, 'profile', { displayName: nextName, pronouns: nextPronouns })
  }

  const discardRestored = () => {
    setName(profile.display_name)
    setPronouns(profile.pronouns ?? '')
    setNameError('')
    setRestored(false)
    discardSettingsDraft(accountId, 'profile')
    updateDirty(profile.display_name, photo, profile.pronouns ?? '')
    nameRef.current?.focus()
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
      setSaveError(failureText(error, 'Could not save your profile. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-busy={saving || undefined}>
      <DialogBody>
        {restored && <RestoredDraftNotice subject="profile" onDiscard={discardRestored} />}
        <ProfileAvatar name={name} url={photo === null ? null : profile.avatar_url} disabled={saving}
          onStage={(next) => { setPhoto(next); updateDirty(name, next) }} />
        <Field label="Display name" required error={nameError}>
          <Input ref={nameRef} autoComplete="nickname" name="display_name" required maxLength={50} value={name} disabled={saving}
            onChange={(event) => {
              const next = event.target.value
              setName(next)
              setNameError('')
              updateDirty(next, photo)
              keep(next, pronouns)
            }} />
        </Field>
        <PronounsField ref={pronounsRef} name="pronouns" value={pronouns} disabled={saving}
          description="How you’d like others to refer to you. Anyone who can view your profile can see this. Leave it empty to show nothing."
          onChange={(next) => { setPronouns(next); updateDirty(name, photo, next); keep(name, next) }} />
      </DialogBody>
      <DialogFooter error={saveError}>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving}>{saving ? 'Saving changes…' : 'Save changes'}</Button>
      </DialogFooter>
    </form>
  )
}
