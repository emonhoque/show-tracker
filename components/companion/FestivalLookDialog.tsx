'use client'

import { useState } from 'react'
import { FESTIVAL_COLORS } from '@/components/companion/FestivalColorDialog'
import { useStageColors } from '@/components/companion/useCompanionAccent'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { NativeSelect } from '@/components/ui/select'
import type { FestivalBranding } from '@/lib/companion/festival-info-items'
import { colourableStages, stageColorsOf, stageVariables } from '@/lib/companion/stage-colors'
import { failureText } from '@/lib/failure-text'
import { UPLOAD_HINT } from '@/lib/image-limits'
import { checkPickedImage, uploadImage } from '@/lib/image-upload-client'
import './festival-color.css'

/*
 * A festival's logo, banner and stage colours (FT-0174 extension, MIG-145), for administrators. Pictures go to the trusted
 * store through the same upload every other picture uses; stage colours are chosen from the festival colour set, and the preview dot is
 * the colour as members will see it in this theme. The accent stays in its own dialog (FestivalColorDialog), unchanged.
 */

type Picture = { url: string | null; file: File | null; preview: string | null }
const pictureOf = (url: string | null | undefined): Picture => ({ url: url ?? null, file: null, preview: url ?? null })
const sameColours = (a: Record<string, string>, b: Record<string, string>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
const stop = { onDragOver: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation() }, onDragEnter: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation() }, onDragLeave: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation() } }

export function FestivalLookDialog({ festivalId, name, branding: given, days, onClose, onSaved }: {
  festivalId: string
  name: string
  branding: FestivalBranding | null
  /** The festival's days, for the stages its timetable names. */
  days: ReadonlyArray<{ schedule: ReadonlyArray<{ stage?: string | null }> }>
  onClose: () => void
  onSaved: () => void
}) {
  // As it stood when the form opened. The page may read its record again behind an open form, and what nobody touched here must not then count as changed.
  const [branding] = useState(given)
  const saved = stageColorsOf(branding?.stage_colors)
  const [logo, setLogo] = useState<Picture>(pictureOf(branding?.logo_url))
  const [banner, setBanner] = useState<Picture>(pictureOf(branding?.banner_url))
  const [colours, setColours] = useState<Record<string, string>>(saved)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const stages = colourableStages(days)
  const fitted = useStageColors(colours)

  const changed = Boolean(logo.file || banner.file) || logo.url !== (branding?.logo_url ?? null) || banner.url !== (branding?.banner_url ?? null) || !sameColours(colours, saved)
  const requestClose = () => {
    if (saving) return
    if (changed) setDiscardOpen(true)
    else onClose()
  }
  const askFirst = (event: Event) => { if (changed) { event.preventDefault(); requestClose() } }

  const take = (set: React.Dispatch<React.SetStateAction<Picture>>) => (file: File | undefined) => {
    if (!file) return
    const problem = checkPickedImage(file)
    if (problem) return setError(problem)
    set((current) => {
      if (current.preview?.startsWith('blob:')) URL.revokeObjectURL(current.preview)
      return { url: current.url, file, preview: URL.createObjectURL(file) }
    })
    setError('')
  }
  const clear = (set: React.Dispatch<React.SetStateAction<Picture>>) => () => set((current) => {
    if (current.preview?.startsWith('blob:')) URL.revokeObjectURL(current.preview)
    return { url: null, file: null, preview: null }
  })
  const setStage = (stage: string, value: string) => setColours((current) => {
    const next = { ...current }
    if (value) next[stage] = value
    else delete next[stage]
    return next
  })

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!changed) return onClose()
    setSaving(true)
    setError('')
    try {
      const logoUrl = logo.file ? await uploadImage('festival', logo.file) : logo.url
      const bannerUrl = banner.file ? await uploadImage('festival', banner.file) : banner.url
      const response = await fetch(`/api/series/${festivalId}/festival/branding`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        // Only what was changed here, so it never puts back what somebody else changed meanwhile.
        body: JSON.stringify({
          logo_url: logoUrl !== (branding?.logo_url ?? null) ? logoUrl : undefined, banner_url: bannerUrl !== (branding?.banner_url ?? null) ? bannerUrl : undefined,
          stage_colors: sameColours(colours, saved) ? undefined : colours,
        }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the branding.')
      onSaved()
    } catch (caught) {
      setError(failureText(caught, 'Could not save the branding.'))
    } finally {
      setSaving(false)
    }
  }

  const dropzone = (id: string, label: string, hint: string, picture: Picture, set: React.Dispatch<React.SetStateAction<Picture>>) => (
    <ImageDropzone id={id} label={label} hint={hint} previewUrl={picture.preview} previewAlt={`${name} ${label.toLowerCase()} preview`} hasImage={Boolean(picture.preview)}
      onSelect={(event) => take(set)(event.target.files?.[0])} onRemove={clear(set)}
      dragHandlers={{ ...stop, onDrop: (event) => { event.preventDefault(); event.stopPropagation(); take(set)(event.dataTransfer.files[0]) } }} />
  )

  return (
    <>
    <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
      <DialogContent size="form" busy={saving} onEscapeKeyDown={askFirst} onInteractOutside={askFirst}>
        <DialogHeader>
          <DialogTitle>Festival branding</DialogTitle>
          <DialogDescription>A logo, a banner and a color for each stage, for everyone. Stage colors are adjusted to each member’s theme, and stage names always stay visible.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody>
            <div className="grid gap-4">
              {dropzone('festival-logo-upload', 'Logo', `Optional. ${UPLOAD_HINT}. Shown beside the festival’s name.`, logo, setLogo)}
              {dropzone('festival-banner-upload', 'Banner', `Optional. ${UPLOAD_HINT}. A wide picture across the top of Festival Mode.`, banner, setBanner)}
              <fieldset className="festival-look-stages">
                <legend className="mb-1 text-sm font-medium">Stage colors</legend>
                {stages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No stages yet. Stages appear here once set times name them.</p>
                ) : stages.map((stage) => (
                  <div key={stage} className="festival-look-stage">
                    <span className="festival-look-stage-name">
                      {stageVariables(fitted, stage) && <span className="companion-stage-dot" style={stageVariables(fitted, stage) as React.CSSProperties} aria-hidden="true" />}
                      {stage}
                    </span>
                    <NativeSelect aria-label={`Color of ${stage}`} value={colours[stage] ?? ''} onChange={(event) => setStage(stage, event.target.value)}>
                      <option value="">No color</option>
                      {FESTIVAL_COLORS.map((colour) => <option key={colour.value} value={colour.value}>{colour.name}</option>)}
                      {colours[stage] && !FESTIVAL_COLORS.some((colour) => colour.value === colours[stage]) && <option value={colours[stage]}>{colours[stage]}</option>}
                    </NativeSelect>
                  </div>
                ))}
              </fieldset>
            </div>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} unsaved={changed} onOpenChange={setDiscardOpen} subject="information" onDiscard={onClose} />
    </>
  )
}
