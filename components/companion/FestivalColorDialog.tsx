'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { failureText } from '@/lib/failure-text'
import './festival-color.css'

/*
 * The festival's own color (FT-0174, D-06): what makes a festival read as itself, in Festival Mode and on its group page. The preview
 * is drawn with the same fitted colors the pages use, in the administrator's current theme, so what is chosen is what is seen.
 */

export const FESTIVAL_COLORS = [
  { name: 'Red', value: '#e03e52' }, { name: 'Orange', value: '#e8590c' }, { name: 'Gold', value: '#e0a100' }, { name: 'Lime', value: '#74a81b' },
  { name: 'Green', value: '#2f9e6f' }, { name: 'Teal', value: '#0f9ba8' }, { name: 'Blue', value: '#1c7ed6' }, { name: 'Indigo', value: '#4c5fd7' },
  { name: 'Violet', value: '#7c4ddb' }, { name: 'Magenta', value: '#b83fc4' }, { name: 'Pink', value: '#d6336c' },
] as const
const HEX = /^#[0-9a-f]{6}$/i

export function FestivalColorDialog({ festivalId, name, accent, proposed = null, poster, onClose, onSaved }: {
  festivalId: string
  name: string
  accent: string | null
  /** A color to begin with: what a correction proposes. */
  proposed?: string | null
  /** The festival's artwork: the colors it takes when none is chosen. */
  poster: string | null | undefined
  onClose: () => void
  onSaved: () => void
}) {
  const [own, setOwn] = useState((proposed ?? accent) !== null)
  const [value, setValue] = useState<string>(proposed ?? accent ?? FESTIVAL_COLORS[4].value)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const typed = value.trim().toLowerCase()
  const valid = HEX.test(typed)
  const preview = useCompanionAccent(poster, festivalId, own && valid ? typed : null)

  const [discardOpen, setDiscardOpen] = useState(false)
  const changed = own !== (accent !== null) || (own && typed !== (accent ?? FESTIVAL_COLORS[4].value).toLowerCase())
  const requestClose = () => {
    if (saving) return
    if (changed) setDiscardOpen(true)
    else onClose()
  }
  const askFirst = (event: Event) => { if (changed) { event.preventDefault(); requestClose() } }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (own && !valid) return setError('Use a color code like #2f9e6f.')
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/series/${festivalId}/festival/branding`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accent: own ? typed : null }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the color.')
      onSaved()
    } catch (caught) {
      setError(failureText(caught, 'Could not save the color.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
    <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
      <DialogContent size="form" busy={saving} onEscapeKeyDown={askFirst} onInteractOutside={askFirst}>
        <DialogHeader>
          <DialogTitle>Festival color</DialogTitle>
          <DialogDescription>Colors Festival Mode and the festival’s page for everyone. Each member sees it adjusted to their own theme, so text stays readable.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody>
            <div className="grid gap-4">
              <div className="festival-color-preview" style={preview} data-own={own ? '' : undefined} aria-hidden="true">
                <p>{name}</p>
                <span className="festival-color-days"><b>Fri</b><i>Sat</i><i>Sun</i></span>
                <span className="festival-color-button">Open tickets</span>
              </div>
              <SegmentedControl label="Where the color comes from" value={own ? 'own' : 'poster'} onValueChange={(next) => { setOwn(next === 'own'); setError('') }}
                options={[{ value: 'poster', label: 'From the poster' }, { value: 'own', label: 'Its own color' }]} className="w-full" />
              {own && (
                <>
                  <fieldset className="festival-color-swatches">
                    <legend className="sr-only">Color</legend>
                    {FESTIVAL_COLORS.map((color) => (
                      <label data-focus-proxy="" key={color.value} style={{ '--swatch': color.value } as React.CSSProperties}>
                        <input type="radio" name="festival-color" value={color.value} checked={typed === color.value} onChange={() => { setValue(color.value); setError('') }} />
                        <span aria-hidden="true">{typed === color.value && <Check />}</span>
                        <span className="sr-only">{color.name}</span>
                      </label>
                    ))}
                  </fieldset>
                  <Field label="Or any other color">
                    <div className="flex items-center gap-2">
                      <input type="color" aria-label="Pick a color" value={valid ? typed : '#000000'} onChange={(event) => { setValue(event.target.value); setError('') }} className="festival-color-well" />
                      <Input value={value} onChange={(event) => setValue(event.target.value)} maxLength={7} spellCheck={false} autoCapitalize="none" className="max-w-32" aria-label="Color code" />
                    </div>
                  </Field>
                </>
              )}
            </div>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} unsaved={changed} onOpenChange={setDiscardOpen} subject="group" onDiscard={onClose} />
    </>
  )
}
