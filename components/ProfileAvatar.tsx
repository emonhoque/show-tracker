'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, User } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { AvatarCropDialog } from '@/components/AvatarCropDialog'
import { AVATAR_ORIGINAL_LIMIT_LABEL, checkAvatarPick, type CropState } from '@/lib/avatar-crop'
import { failureText } from '@/lib/failure-text'
import { avatarMimeTypes } from '@/lib/profile-avatar'

async function saveProfilePhoto(file: File | null): Promise<string | null> {
  const response = await fetch('/api/profile/avatar', file
    ? { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }
    : { method: 'DELETE' })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || !('avatar_url' in data)) {
    throw new Error(data?.error ?? 'Could not save your profile photo. Try again.')
  }
  return data.avatar_url
}

export function ProfileAvatarPreview({ name, url, size = 56 }: {
  name: string
  url: string | null
  size?: 56 | 76
}) {
  return <Avatar name={name} url={url} size={size} className="text-lg" />
}

export function ProfileAvatar({
  name, url, onChange, onStage, onPendingChange, disabled = false, compact = false, save = saveProfilePhoto, decode, render,
}: {
  name: string
  url: string | null
  disabled?: boolean
  /** The photo itself is the button, for setup, where it sits beside the name. Edit profile keeps the labelled row. */
  compact?: boolean
  /** The UI Kit supplies an in-memory save. Account screens use the protected route. */
  save?: (file: File | null) => Promise<string | null>
  /** The photo editor's decoding and output (lib/avatar-crop.ts by default; tests supply their own). */
  decode?: (file: File) => Promise<HTMLCanvasElement>
  render?: (source: HTMLCanvasElement, state: CropState) => Promise<File>
} & (
  | { onChange: (url: string | null) => void; onStage?: never; onPendingChange?: (pending: boolean) => void }
  | { onStage: (file: File | null) => void; onChange?: never; onPendingChange?: never }
)) {
  const input = useRef<HTMLInputElement>(null)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const removeButton = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState<'upload' | 'remove' | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const [removeError, setRemoveError] = useState('')
  const [status, setStatus] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  // A picked photo waiting in the editor (FC-048, QA-005).
  const [editing, setEditing] = useState<File | null>(null)

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview)
  }, [preview])

  /** A picked photo goes to the editor first; only its small square result is staged or uploaded. */
  function pickPhoto(file: File) {
    if (pending || disabled) return
    setError('')
    setRemoveError('')
    setStatus('')
    const problem = checkAvatarPick(file)
    if (problem === 'type') { setError('Choose a JPEG, PNG, or WebP image.'); return }
    if (problem === 'size') { setError(`Choose an image that is ${AVATAR_ORIGINAL_LIMIT_LABEL} or smaller.`); return }
    setEditing(file)
  }

  async function changePhoto(file: File | null) {
    if (pending || disabled) return
    setError('')
    setRemoveError('')
    setStatus('')

    if (onStage) {
      setPreview(file ? URL.createObjectURL(file) : null)
      onStage(file)
      setStatus(file ? 'Photo ready to save.' : 'Photo will be removed when you save.')
      if (!file) uploadButton.current?.focus()
      return
    }

    if (file) setPreview(URL.createObjectURL(file))
    setPending(file ? 'upload' : 'remove')
    onPendingChange?.(true)
    try {
      const next = await save(file)
      onChange(next)
      setConfirmOpen(false)
      setStatus(file ? 'Profile photo updated.' : 'Profile photo removed.')
    } catch (cause) {
      const message = failureText(cause, 'Could not save your profile photo. Try again.')
      if (file) setError(message)
      else setRemoveError(message)
    } finally {
      setPreview(null)
      setPending(null)
      onPendingChange?.(false)
    }
  }

  const hasPhoto = Boolean(preview ?? url)

  return (
    <div data-slot="profile-avatar" className="grid gap-2.5">
      <input ref={input} type="file" accept={avatarMimeTypes.join(',')} hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) pickPhoto(file)
        }} />
      {compact ? (
        <div className="grid justify-items-center gap-1">
          <button ref={uploadButton} type="button" disabled={disabled || Boolean(pending)} aria-busy={pending === 'upload' || undefined}
            aria-label={hasPhoto ? 'Change profile photo' : 'Add a profile photo (optional)'} className="profile-photo-button"
            onClick={() => input.current?.click()}>
            {hasPhoto || name.trim()
              ? <ProfileAvatarPreview name={name} url={preview ?? url} size={76} />
              : <span className="profile-photo-empty"><User aria-hidden="true" /></span>}
            <span className="profile-photo-badge"><Camera aria-hidden="true" /></span>
          </button>
          {hasPhoto && (
            <Button ref={removeButton} type="button" variant="ghost" size="sm" className="text-danger hover:bg-danger/10"
              aria-label="Remove profile photo" disabled={disabled || Boolean(pending)}
              onClick={() => { if (onStage) void changePhoto(null); else { setRemoveError(''); setConfirmOpen(true) } }}>
              Remove
            </Button>
          )}
        </div>
      ) : <div className="flex items-start gap-3">
        <ProfileAvatarPreview name={name} url={preview ?? url} size={76} />
        <div className="grid min-w-0 gap-2">
          <p className="text-sm font-bold">Profile photo <span className="font-normal text-muted-foreground">(optional)</span></p>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button ref={uploadButton} type="button" variant="outline" disabled={disabled || pending === 'remove'}
              aria-label={hasPhoto ? 'Change profile photo' : 'Upload profile photo'}
              loading={pending === 'upload'} onClick={() => input.current?.click()}>
              {pending !== 'upload' && <ImagePlus aria-hidden="true" />}
              {pending === 'upload' ? 'Uploading…' : hasPhoto ? 'Change' : 'Upload'}
            </Button>
            {hasPhoto && (
              <Button ref={removeButton} type="button" variant="ghost" className="text-danger hover:bg-danger/10"
                aria-label="Remove profile photo"
                disabled={disabled || Boolean(pending)} onClick={() => {
                  if (onStage) void changePhoto(null)
                  else { setRemoveError(''); setConfirmOpen(true) }
                }}>
                Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">JPEG, PNG, or WebP · up to {AVATAR_ORIGINAL_LIMIT_LABEL} · you can crop it before saving</p>
        </div>
      </div>}
      {error && <Alert tone="danger">{error}</Alert>}
      <AvatarCropDialog file={editing} decode={decode} render={render}
        onCancel={() => { setEditing(null); uploadButton.current?.focus() }}
        onConfirm={(prepared) => { setEditing(null); void changePhoto(prepared) }} />
      <p role="status" className={status ? 'text-sm text-muted-foreground' : 'sr-only'}>{status}</p>
      {!onStage && <ConfirmDialog open={confirmOpen} onOpenChange={(open) => { if (pending !== 'remove') setConfirmOpen(open) }}
        title="Remove profile photo?" description="Your initials will appear in its place."
        confirmLabel="Remove photo" loadingLabel="Removing…" loading={pending === 'remove'} error={removeError}
        onConfirm={() => void changePhoto(null)} onCloseAutoFocus={(event) => {
          event.preventDefault()
          const trigger = removeButton.current ?? uploadButton.current
          trigger?.focus()
        }} />}
    </div>
  )
}
