'use client'

// The Recap artwork export (MAINT-08.4, MAINT-14, B-119): choose a style and a size, see the finished picture, save
// it. An annual Recap is drawn in its year's own colours, All time in the member's selected theme palette; light and
// dark never change either. Nothing is remembered: every choice starts
// again when the dialog closes (the poster choice of Poster Wall and the optional own rank included). The PNG is made for the preview, so Download and Share act on a file that already
// exists, directly from the member's tap, and only on the choice now shown.
import { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { Download, RefreshCw, Share2 } from 'lucide-react'
import { useTheme } from '@/components/ThemeProvider'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { PosterPicker } from '@/components/recap/PosterPicker'
import { defaultThemeId } from '@/lib/theme-registry'
import { ARTWORK_FORMATS, DEFAULT_ARTWORK_FORMAT, type ArtworkFormatId } from '@/lib/artwork/formats'
import type { loadFlyer } from '@/lib/artwork/create'
import { recapColorsFor, recapPaletteKey } from '@/lib/artwork/recap/colors'
import { chosenPool, type PosterSelection } from '@/lib/artwork/recap/selection'
import { createRecapImage, drawRecapThumbnail, EMPTY_ASSETS, loadRecapAssets, type LoadedAssets } from '@/lib/artwork/recap/create'
import { firstName, ownRank, recapArtworkInput } from '@/lib/artwork/recap/input'
import { periodLine, rankLine } from '@/lib/artwork/recap/kit'
import { recapFileName, recapStyles, unavailable, type RecapStyleId } from '@/lib/artwork/recap/render'
import { canShareImageFile, isPhone, shareOrDownload } from '@/lib/artwork/share'
import { downloadFile } from '@/lib/download'
import { useExportBrandName } from '@/lib/hooks/use-export-brand-name'
import type { AnyRecap } from '@/lib/recap-stats'

interface Props {
  recap: AnyRecap
  displayName: string
  /** How a flyer is fetched. The application uses the image proxy; the UI Kit paints its own. */
  load?: typeof loadFlyer
}

export function RecapArtworkDialog({ open, onOpenChange, ...props }: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="recap-export">
        {/* Mounted only while open, so choices and loaded flyers are dropped on close. Keyed by period, so another
            year or All time starts afresh: no flyer, preview or thumbnail of the previous period can stand in. */}
        <ArtworkExport key={String(props.recap.year)} {...props} />
      </DialogContent>
    </Dialog>
  )
}

function ArtworkExport({ recap, displayName, load }: Props) {
  const { preferences } = useTheme()
  const themeId = preferences.theme_id ?? defaultThemeId
  const [now] = useState(() => new Date())
  const [phone] = useState(isPhone)
  // A phone whose share sheet takes files gets Share alone: the sheet offers Save Image (FC-048, QA-010).
  const [shareable] = useState(canShareImageFile)
  const [includeName, setIncludeName] = useState(true)
  // FT-0388: whether "Show Tracker" is written beside the mark, as saved on the account. Nothing is drawn until it has been read.
  const brand = useExportBrandName()
  const brandName = brand.shown !== false
  // FT-0313: the member's own rank, off until they turn it on, and offered only when there is a rank to print.
  const [includeRank, setIncludeRank] = useState(false)
  const rankOffer = ownRank(recap.personal)
  const input = useMemo(() => recapArtworkInput(recap, { displayName, includeName, includeRank, now })!, [recap, displayName, includeName, includeRank, now])
  // The same colours feed the preview, the thumbnails and so the saved or shared file (which is the preview's PNG).
  const colors = recapColorsFor(input.year, themeId)
  const styles = useMemo(() => recapStyles(input.year), [input.year])
  const [sources] = useState(() => input.flyers)
  const [picked, setPicked] = useState<RecapStyleId>(sources.length ? 'wall' : 'numbers')
  const [format, setFormat] = useState<ArtworkFormatId>(DEFAULT_ARTWORK_FORMAT)
  const [loaded, setLoaded] = useState<LoadedAssets | null>(sources.length ? null : EMPTY_ASSETS)
  // FT-0210: null is the automatic wall; otherwise the member's priority list over the loaded flyers.
  const [selection, setSelection] = useState<PosterSelection | null>(null)
  const assets = useMemo<LoadedAssets | null>(
    () => (loaded && selection ? { ...loaded, flyers: chosenPool(loaded.flyers, selection), chosen: selection.all ? 'all' : true } : loaded),
    [loaded, selection],
  )

  useEffect(() => {
    if (!sources.length) return
    let live = true
    loadRecapAssets(sources, { cancelled: () => !live, load })
      .catch(() => ({ ...EMPTY_ASSETS, failed: sources.length }))
      .then((next) => { if (live) setLoaded(next) })
    return () => { live = false }
  }, [sources, load])

  // Until the flyers have arrived, Poster Wall is assumed possible.
  const reason = (style: RecapStyleId) => unavailable(style, input, assets ? assets.flyers.length : sources.length)
  const style = reason(picked) ? 'numbers' : picked
  const waiting = style === 'wall' && !assets
  const unread = brand.shown === null
  const key = `${style}|${format}|${includeName}|${includeRank}|${brandName}|${recapPaletteKey(input.year, themeId)}${style === 'wall' && selection ? `|${selection.order.join('.')}-${selection.left.join('.')}` : ''}`
  const size = ARTWORK_FORMATS.find((candidate) => candidate.id === format)!
  const label = styles.find((candidate) => candidate.id === style)!.label
  const fileName = recapFileName(input.year, style, format)

  const [preview, setPreview] = useState<{ key: string; blob: Blob; url: string } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [note, setNote] = useState<{ key: string; text: string } | null>(null)

  useEffect(() => {
    if (waiting || unread) return
    let live = true
    createRecapImage(style, input, format, assets ?? EMPTY_ASSETS, colors, brandName).then(
      (blob) => {
        if (!live) return
        setFailedKey(null)
        setPreview({ key, blob, url: URL.createObjectURL(blob) })
      },
      (error) => {
        console.error('Error creating Recap artwork:', error)
        if (live) setFailedKey(key)
      },
    )
    return () => { live = false }
  }, [key, style, input, format, assets, waiting, unread, attempt, colors, brandName])

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  const thumbnails = useRef(new Map<RecapStyleId, HTMLCanvasElement>())
  useEffect(() => {
    let live = true
    const draw = async () => {
      for (const { id } of styles) {
        // Yield between full-size draws so the choices stay responsive.
        await new Promise((resolve) => setTimeout(resolve))
        if (!live) return
        const target = thumbnails.current.get(id)
        const count = assets ? assets.flyers.length : 0
        if (!target || unavailable(id, input, count)) continue
        await drawRecapThumbnail(target, id, input, format, assets ?? EMPTY_ASSETS, colors, brandName).catch(() => {})
      }
    }
    void draw()
    return () => { live = false }
  }, [styles, input, format, assets, colors, brandName])

  const failed = failedKey === key
  const ready = !waiting && !failed && preview?.key === key

  let message = ''
  let warning = false
  if (sources.length && assets && !assets.flyers.length) {
    message = 'None of your flyers could be loaded, so Poster Wall is unavailable. Close and reopen to try again.'
    warning = true
  } else if (style === 'wall' && assets) {
    warning = assets.failed > 0 || assets.stopped
    message = assets.failed > 0
      ? `${assets.failed} ${assets.failed === 1 ? 'flyer' : 'flyers'} could not be loaded and ${assets.failed === 1 ? 'was' : 'were'} left out.`
      : assets.stopped ? 'Some flyers took too long to load and were left out.' : 'Flyers appear as uploaded. Check the preview before sharing.'
  }
  const status = note?.key === key ? note.text : message

  const save = () => {
    if (!ready) return
    downloadFile(preview.blob, fileName)
    setNote({ key, text: `Saved ${fileName}` })
  }
  const share = async () => {
    if (!ready) return
    // Called straight from the tap: nothing is awaited before the share sheet opens.
    const outcome = await shareOrDownload(preview.blob, fileName)
    if (outcome === 'downloaded') setNote({ key, text: `Sharing is not available here, so ${fileName} was saved.` })
  }

  const first = firstName(displayName)
  const unavailableNotes = styles.flatMap((option) => {
    const why = reason(option.id)
    return why ? [`${option.label}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`] : []
  })
  const allTime = input.year === 'all'
  const description = allTime
    ? `All-time Recap (${periodLine(input)})`
    : `${input.year} Recap${input.complete ? '' : `, so far (through ${input.through})`}`
  const alt = allTime
    ? `Preview: ${label}, ${size.label}. ${input.shows} ${input.shows === 1 ? 'show' : 'shows'}, all time.`
    : `Preview: ${label}, ${size.label}. ${input.shows} ${input.shows === 1 ? 'show' : 'shows'} in ${input.year}.`

  return (
    <>
      <div className="recap-export-head">
        <DialogTitle>{shareable ? 'Share artwork' : 'Download artwork'}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      <div className="recap-export-body">
        <div className="recap-export-stage" aria-busy={!ready && !failed}>
          {preview && !waiting && !failed && (
            <div className="recap-export-frame">
              <Image src={preview.url} alt={alt} fill unoptimized />
            </div>
          )}
          {(waiting || failed || !preview) && (
            <div className="recap-export-message">
              <p>{failed ? 'The image could not be created.' : waiting ? 'Loading your flyers…' : 'Creating your image…'}</p>
              {failed && (
                <Button variant="outline" size="sm" onClick={() => { setFailedKey(null); setAttempt((value) => value + 1) }}>
                  <RefreshCw aria-hidden="true" />Try again
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="recap-export-side">
          <div className="recap-export-options">
            <fieldset>
              <legend>Style</legend>
              <div className="recap-export-styles">
                {styles.map((option) => {
                  const blank = reason(option.id) ? 'Not available' : option.id === 'wall' && !assets ? 'Loading flyers…' : ''
                  return (
                    <label key={option.id} className="recap-export-style" data-focus-proxy="" title={option.line}>
                      <input type="radio" name="recap-artwork-style" value={option.id} checked={style === option.id}
                        disabled={Boolean(reason(option.id))} onChange={() => setPicked(option.id)} />
                      <canvas ref={(node) => { if (node) thumbnails.current.set(option.id, node) }} width={216} height={270} hidden={Boolean(blank)} aria-hidden="true" />
                      {blank && <span className="recap-export-blank" aria-hidden="true">{blank}</span>}
                      <span className="recap-export-name">{option.label}</span>
                    </label>
                  )
                })}
              </div>
              {unavailableNotes.map((text) => <p key={text} className="recap-export-hint">{text}</p>)}
            </fieldset>
            <fieldset>
              <legend>Size</legend>
              <SegmentedControl label="Size" className="w-full" value={format} onValueChange={setFormat}
                options={ARTWORK_FORMATS.map((option) => ({ value: option.id, label: option.label }))} />
              <p className="recap-export-hint">
                {size.width} × {size.height}{format === 'story' ? ' · text stays clear of the story controls' : ''}
              </p>
            </fieldset>
            {style === 'wall' && loaded && (
              <PosterPicker pool={loaded.flyers} selection={selection} format={format} allTime={allTime} onChange={setSelection} />
            )}
            {/* A label, so the whole row works the switch. */}
            <label className="recap-export-switch">
              <span>
                <span id="recap-export-name-label">Include first name</span>
                <span id="recap-export-name-note" className="recap-export-hint">
                  {first ?? 'Your display name looks like an email address, so it is left out.'}
                </span>
              </span>
              <Switch checked={includeName && Boolean(first)} onCheckedChange={setIncludeName} disabled={!first}
                aria-labelledby="recap-export-name-label" aria-describedby="recap-export-name-note" />
            </label>
            {rankOffer && (
              <label className="recap-export-switch">
                <span>
                  <span id="recap-export-rank-label">Include my community rank</span>
                  <span id="recap-export-rank-note" className="recap-export-hint">
                    {rankLine({ ...input, rank: { position: rankOffer.position, total: rankOffer.total, tied: rankOffer.tied } })}. Only your own place, no one else.
                  </span>
                </span>
                <Switch checked={includeRank} onCheckedChange={setIncludeRank}
                  aria-labelledby="recap-export-rank-label" aria-describedby="recap-export-rank-note" />
              </label>
            )}
            <label className="recap-export-switch">
              <span>
                <span id="recap-export-brand-label">Show Tracker name</span>
                <span id="recap-export-brand-note" className="recap-export-hint">
                  {brand.unsaved ? 'This choice could not be saved, so it applies to this image only.' : 'Off leaves only the mark on the image.'}
                </span>
              </span>
              <Switch checked={brandName} disabled={unread} onCheckedChange={(on) => void brand.change(on)}
                aria-labelledby="recap-export-brand-label" aria-describedby="recap-export-brand-note" />
            </label>
            <p className="recap-export-hint">
              Attendance, artists and venues only{includeRank ? ', and your own community rank' : ''}. Never spending, tickets, badges{includeRank ? '' : ', rank'} or other members.
            </p>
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
