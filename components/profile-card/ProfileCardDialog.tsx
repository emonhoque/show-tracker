'use client'

// The profile card (FT-0213): choose a design, a size and what the card shows, see it as it will be saved, and save or share it. The same dialog as
// the Recap artwork (components/recap/artwork-export.css), drawn by the same engine on this device in the palette of the member's theme. The PNG is
// made for the preview, so Save and Share act on a file that already exists, straight from the tap. Every choice starts again when it closes.

import { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { Download, RefreshCw, Share2 } from 'lucide-react'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { useTheme } from '@/components/ThemeProvider'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import type { loadFlyer } from '@/lib/artwork/create'
import { RECAP_COLORS } from '@/lib/artwork/recap/colors'
import { createCardImage, drawCardThumbnail, loadCardPictures } from '@/lib/artwork/profile-card/create'
import {
  availableBlocks, CARD_BLOCKS, CARD_FORMATS, cardFileName, cardInput, defaultChoices, withoutHidden,
  type CardBlock, type CardChoices, type CardFormat, type ProfileCardSource,
} from '@/lib/artwork/profile-card/input'
import { CARD_STYLES, cardFormat, type CardPictures, type CardStyle } from '@/lib/artwork/profile-card/render'
import { canShareImageFile, isPhone, shareOrDownload } from '@/lib/artwork/share'
import { downloadFile } from '@/lib/download'
import { defaultThemeId } from '@/lib/theme-registry'
import '@/components/recap/artwork-export.css'

interface Props {
  /** Made-up data for the UI Kit; the application reads the member's own. */
  source?: ProfileCardSource
  /** How a picture is fetched. The application uses the image proxy. */
  load?: typeof loadFlyer
}

export function ProfileCardDialog({ open, onOpenChange, source: given, load }: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [read, setRead] = useState<ProfileCardSource | null>(given ?? null)
  const { choices: features } = useFeatures()
  const source = useMemo(() => read && withoutHidden(read, features), [read, features])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (given) return
    const abort = new AbortController()
    fetch('/api/profile/card', { signal: abort.signal })
      .then(async (response) => { if (!response.ok) throw new Error('card'); setRead(await response.json() as ProfileCardSource) })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [given, attempt])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {source ? <DialogContent className="recap-export"><CardExport source={source} load={load} /></DialogContent> : (
        <DialogContent>
          <DialogTitle>Profile card</DialogTitle>
          {failed ? <ErrorState title="Your profile card could not be prepared" onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
            : <Spinner label="Loading" />}
        </DialogContent>
      )}
    </Dialog>
  )
}

function CardExport({ source, load }: { source: ProfileCardSource; load?: typeof loadFlyer }) {
  const { preferences } = useTheme()
  const themeId = preferences.theme_id ?? defaultThemeId
  const colors = RECAP_COLORS[themeId]
  const [phone] = useState(isPhone)
  const [shareable] = useState(canShareImageFile)
  const [style, setStyle] = useState<CardStyle>('pass')
  const [format, setFormat] = useState<CardFormat>('portrait')
  const [choices, setChoices] = useState<CardChoices>(defaultChoices)
  const offered = useMemo(() => CARD_BLOCKS.filter(({ id }) => availableBlocks(source).includes(id)).map((block) => (
    block.id === 'shows' && !source.shows.favorites ? { ...block, label: 'Recent shows' } : block
  )), [source])
  const input = useMemo(() => cardInput(source, choices), [source, choices])

  // The photo and the posters are loaded once; one that fails is left out.
  const [pictures, setPictures] = useState<CardPictures | null>(null)
  useEffect(() => {
    let live = true
    void loadCardPictures({ avatarUrl: source.member.avatarUrl, shows: source.shows }, load).then((loaded) => { if (live) setPictures(loaded) })
    return () => { live = false }
  }, [source, load])

  const key = [style, format, themeId, pictures ? 'pictures' : 'waiting', ...offered.filter(({ id }) => choices[id]).map(({ id }) => id)].join('|')
  const [preview, setPreview] = useState<{ key: string; blob: Blob; url: string; omitted: CardBlock[] } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [note, setNote] = useState<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!pictures) return
    let live = true
    createCardImage(style, input, format, pictures, colors).then(
      ({ blob, report }) => { if (live) { setFailedKey(null); setPreview({ key, blob, url: URL.createObjectURL(blob), omitted: report.omitted }) } },
      (error) => { console.error('Error creating the profile card:', error); if (live) setFailedKey(key) },
    )
    return () => { live = false }
  }, [key, style, input, format, pictures, colors, attempt])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  const thumbnails = useRef(new Map<CardStyle, HTMLCanvasElement>())
  useEffect(() => {
    if (!pictures) return
    let live = true
    void (async () => {
      for (const { id } of CARD_STYLES) {
        await new Promise((resolve) => setTimeout(resolve))
        const target = thumbnails.current.get(id)
        if (!live || !target) continue
        await drawCardThumbnail(target, id, input, format, pictures, colors).catch(() => {})
      }
    })()
    return () => { live = false }
  }, [input, format, pictures, colors])

  const failed = failedKey === key
  const ready = !failed && preview?.key === key
  const fileName = cardFileName(style, format)
  const size = cardFormat(format)
  const omitted = ready ? offered.filter(({ id }) => preview!.omitted.includes(id)).map(({ label }) => label) : []
  const warning = omitted.length > 0 ? `No room on this design for: ${omitted.join(', ')}.` : ''
  const status = !ready ? '' : note?.key === key ? note.text : warning || 'Check the preview before sharing.'
  const label = CARD_STYLES.find((option) => option.id === style)!.label

  const save = () => { if (!ready) return; downloadFile(preview!.blob, fileName); setNote({ key, text: `Saved ${fileName}` }) }
  const share = async () => {
    if (!ready) return
    const outcome = await shareOrDownload(preview!.blob, fileName)
    if (outcome === 'downloaded') setNote({ key, text: `Sharing is not available here, so ${fileName} was saved.` })
  }

  return (
    <>
      <div className="recap-export-head">
        <DialogTitle>Profile card</DialogTitle>
        <DialogDescription>A picture of your concert life to save or share</DialogDescription>
      </div>
      <div className="recap-export-body">
        <div className="recap-export-stage" aria-busy={!ready && !failed}>
          {ready ? (
            <div className="recap-export-frame"><Image src={preview!.url} alt={`Preview: ${label}, ${size.label}.`} fill unoptimized /></div>
          ) : (
            <div className="recap-export-message">
              <p>{failed ? 'The image could not be created.' : 'Creating your image…'}</p>
              {failed && <Button variant="outline" size="sm" onClick={() => { setFailedKey(null); setAttempt((value) => value + 1) }}><RefreshCw aria-hidden="true" />Try again</Button>}
            </div>
          )}
        </div>
        <div className="recap-export-side">
          <div className="recap-export-options">
            <fieldset>
              <legend>Style</legend>
              <div className="recap-export-styles">
                {CARD_STYLES.map((option) => (
                  <label key={option.id} className="recap-export-style" data-focus-proxy="" title={option.line}>
                    <input type="radio" name="profile-card-style" value={option.id} checked={style === option.id} onChange={() => setStyle(option.id)} />
                    <canvas ref={(node) => { if (node) thumbnails.current.set(option.id, node) }} width={216} height={270} aria-hidden="true" />
                    <span className="recap-export-name">{option.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Size</legend>
              <SegmentedControl label="Size" className="w-full" value={format} onValueChange={setFormat}
                options={CARD_FORMATS.map((id) => ({ value: id, label: cardFormat(id).label }))} />
              <p className="recap-export-hint">{size.width} × {size.height}</p>
            </fieldset>
            <fieldset>
              <legend>On the card</legend>
              {offered.map(({ id, label: name, private: hidden }) => (
                <label key={id} className="recap-export-switch">
                  <span>
                    <span id={`card-block-${id}`}>{name}</span>
                    {hidden && <span id={`card-note-${id}`} className="recap-export-hint">Only you see this in the app.</span>}
                  </span>
                  <Switch checked={choices[id]} onCheckedChange={(on) => setChoices((current) => ({ ...current, [id]: on }))}
                    aria-labelledby={`card-block-${id}`} aria-describedby={hidden ? `card-note-${id}` : undefined} />
                </label>
              ))}
            </fieldset>
            <p className="recap-export-hint">Never spending, tickets, email, secret badges or your Journal.</p>
          </div>
          <div className="recap-export-foot">
            <p role="status" className="recap-export-status" data-warning={warning && note?.key !== key ? '' : undefined}>{status}</p>
            <div className="recap-export-actions">
              {shareable ? (
                <Button onClick={() => void share()} disabled={!ready}><Share2 aria-hidden="true" />Share</Button>
              ) : (
                <Button onClick={save} disabled={!ready}><Download aria-hidden="true" />{phone ? 'Save image' : 'Download'}</Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
