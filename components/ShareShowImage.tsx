'use client'

// The show card's image action (MAINT-08.2). It opens a preview of the finished picture before anything is saved or
// shared (FC-048, QA-002): choose a size, see the exact PNG (the whole flyer is drawn contained, never cropped), then
// Share or Download that same file, or Cancel. On a phone whose share sheet takes files, Share is the one action,
// because the sheet already offers Save Image (QA-010); elsewhere it is Download, and a refused share still downloads.
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Copy, Download, RefreshCw, Share2 } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label, Switch } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { hasShowStarted } from '@/lib/attendance'
import { unnamedCountLabel, type AttendeeNames } from '@/lib/attendee-names'
import { useCopy } from '@/lib/hooks/use-copy'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { formatShowAsText } from '@/lib/show-share'
import { ARTWORK_FORMATS, DEFAULT_ARTWORK_FORMAT, type ArtworkFormatId } from '@/lib/artwork/formats'
import { artworkFileName, artworkInput, type ArtworkSource } from '@/lib/artwork/input'
import { canShareImageFile, download, isPhone, shareOrDownload } from '@/lib/artwork/share'
import { useExportBrandName } from '@/lib/hooks/use-export-brand-name'
import './share-show-image.css'

interface ShareShowImageProps {
  show: ArtworkSource
  className?: string
  /** The icon alone (the show card's action bar); by default the word stands beside it, and the row it is in decides when it gives way. */
  iconOnly?: boolean
}

const FLYER_NOTE = 'The flyer could not be loaded, so the image shows the lineup instead.'
const NAMES_FAILED = 'The names could not be loaded. Try again.'
const noopSubscribe = () => () => {}

/** Share on a phone whose share sheet takes files, otherwise Download; Download during server rendering. */
function useShareable() {
  return useSyncExternalStore(noopSubscribe, canShareImageFile, () => false)
}

export function ShareShowImage({ show, className, iconOnly = false }: ShareShowImageProps) {
  const [open, setOpen] = useState(false)
  const shareable = useShareable()
  const mounted = useOnceOpen(open)
  const verb = shareable ? 'Share' : 'Download'
  return (
    <>
      <ActionButton type="button" iconOnly={iconOnly} aria-label={`${verb} show image`} title={`${verb} show image`} className={className} onClick={() => setOpen(true)}>
        {shareable ? <Share2 aria-hidden="true" /> : <Download aria-hidden="true" />}
        {!iconOnly && <span className="show-action-label">{verb}</span>}
      </ActionButton>
      {mounted && <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="form" className="show-artwork-dialog">
          {/* Mounted only while open: previews are made on demand and released on close. */}
          {open && <ShowArtworkPreview show={show} shareable={shareable} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>}
    </>
  )
}

type Made = { blob: Blob; url: string; flyerFailed: boolean }

function ShowArtworkPreview({ show, shareable, onDone }: { show: ArtworkSource; shareable: boolean; onDone: () => void }) {
  const { showToast } = useToast()
  const copy = useCopy()
  // Who is going or went is off until the member switches it on; the names then come from the server, which has already
  // left out every member who opted out (FT-0305).
  const [includeNames, setIncludeNames] = useState(false)
  const [names, setNames] = useState<AttendeeNames | null>(null)
  const [namesState, setNamesState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const input = useMemo(() => artworkInput(show, includeNames ? names : null), [show, includeNames, names])
  const switchId = useId()
  const brandId = useId()
  const brand = useExportBrandName()
  const past = hasShowStarted(show.date_time)
  const [format, setFormat] = useState<ArtworkFormatId>(DEFAULT_ARTWORK_FORMAT)
  // A picture per size, for the names on or off.
  const [made, setMade] = useState<Partial<Record<string, Made>>>({})
  const [failed, setFailed] = useState<ArtworkFormatId | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [working, setWorking] = useState(false)
  const urls = useRef<string[]>([])
  const [phone] = useState(isPhone)

  const variant = `${input.attendees ? 'names' : 'plain'}${brand.shown === false ? '-unnamed' : ''}`
  const current = made[`${variant}:${format}`]
  const size = ARTWORK_FORMATS.find((candidate) => candidate.id === format)!
  const fileName = artworkFileName(input.title, format)

  useEffect(() => {
    if (brand.shown === null || made[`${variant}:${format}`]) return
    let live = true
    // The drawing code is large and every card has this button, so it comes with the first picture.
    import('@/lib/artwork/create').then(({ createArtwork }) => createArtwork(input, format, brand.shown !== false)).then(
      ({ blob, flyerFailed }) => {
        const url = URL.createObjectURL(blob)
        urls.current.push(url)
        if (live) {
          setFailed(null)
          setMade((previous) => ({ ...previous, [`${variant}:${format}`]: { blob, url, flyerFailed } }))
        }
      },
      (error) => {
        console.error('Error generating show image:', error)
        if (live) setFailed(format)
      },
    )
    return () => { live = false }
  }, [format, input, made, attempt, variant, brand.shown])

  useEffect(() => () => { for (const url of urls.current) URL.revokeObjectURL(url) }, [])

  const changeNames = async (on: boolean) => {
    if (!on) { setIncludeNames(false); return }
    if (names) { setIncludeNames(true); return }
    setNamesState('loading')
    try {
      const response = await fetch(`/api/shows/${encodeURIComponent(show.id)}/attendee-names`, { cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.names) || typeof data?.more !== 'number') throw new Error()
      setNames({ names: data.names.filter((name: unknown): name is string => typeof name === 'string'), more: data.more })
      setIncludeNames(true)
      setNamesState('idle')
    } catch {
      setNamesState('failed')
    }
  }

  const copyDetails = async () => {
    // The same text as Copy info in the show's menu: one function writes both.
    await copy(formatShowAsText(show, window.location.origin), 'Show info')
  }

  const deliver = async () => {
    if (!current) return
    setWorking(true)
    try {
      // The file is the preview's own PNG, handed over straight from the tap.
      if (shareable) {
        const outcome = await shareOrDownload(current.blob, fileName)
        if (outcome === 'cancelled') return
        if (outcome === 'downloaded') {
          showToast({ title: 'Image downloaded', description: 'Sharing is not available here, so the image was saved to your downloads.', type: 'success', duration: 4000 })
        }
      } else {
        download(current.blob, fileName)
        showToast({ title: 'Image downloaded', description: 'The show image was saved to your downloads.', type: 'success', duration: 3000 })
      }
      onDone()
    } finally {
      setWorking(false)
    }
  }

  const isFailed = failed === format && !current
  const primary = shareable ? 'Share' : phone ? 'Save image' : 'Download'
  return (
    <>
      <DialogHeader>
        <DialogTitle>{shareable ? 'Share show image' : 'Download show image'}</DialogTitle>
        <DialogDescription>{input.title}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <SegmentedControl label="Size" className="w-full" value={format} onValueChange={setFormat}
          options={ARTWORK_FORMATS.map((option) => ({ value: option.id, label: option.label }))} />
        <p className="show-artwork-hint">{size.width} × {size.height}</p>
        <div className="show-artwork-option">
          <Label htmlFor={switchId}>{past ? 'Show who went' : 'Show who is going'}</Label>
          <Switch id={switchId} checked={includeNames} disabled={namesState === 'loading'}
            aria-describedby={`${switchId}-note`} onCheckedChange={(on) => void changeNames(on)} />
        </div>
        <p id={`${switchId}-note`} role="status" className="show-artwork-hint">
          {namesState === 'loading' ? 'Loading names…'
            : namesState === 'failed' ? NAMES_FAILED
            : includeNames && !input.attendees ? (past ? 'No member is recorded as having gone.' : 'No member is marked Going yet.')
            : includeNames && !input.attendees?.names.length ? (past ? 'Nobody who went shares their name, so the image shows the count only.' : 'Nobody marked Going shares their name, so the image shows the count only.')
            : includeNames && input.attendees ? `The image will read: ${[`${input.attendees.label}:`, ...input.attendees.names, unnamedCountLabel(input.attendees)].filter(Boolean).join(' ')}`
            : ''}
        </p>
        <div className="show-artwork-option">
          <Label htmlFor={brandId}>Show Tracker name</Label>
          <Switch id={brandId} checked={brand.shown !== false} disabled={brand.shown === null} onCheckedChange={(on) => void brand.change(on)} />
        </div>
        {brand.unsaved && <p role="status" className="show-artwork-hint">This choice could not be saved, so it applies to this image only.</p>}
        <div className="show-artwork-stage" aria-busy={!current && !isFailed}>
          {current ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local blob of the exact PNG that is shared or saved
            <img src={current.url} alt={`Preview: ${input.title}, ${size.label}, ${size.width} by ${size.height}.`} />
          ) : (
            <div className="show-artwork-message">
              {isFailed ? (
                <>
                  <p>The image could not be created.</p>
                  <Button variant="outline" size="sm" onClick={() => { setFailed(null); setAttempt((value) => value + 1) }}>
                    <RefreshCw aria-hidden="true" />Try again
                  </Button>
                </>
              ) : (
                <><Spinner /><p>Creating your image…</p></>
              )}
            </div>
          )}
        </div>
        <p role="status" className="show-artwork-hint">{current?.flyerFailed ? FLYER_NOTE : ''}</p>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="button" variant="outline" onClick={() => void copyDetails()}>
          <Copy aria-hidden="true" />Copy info
        </Button>
        <Button type="button" onClick={() => void deliver()} disabled={!current} loading={working}>
          {shareable ? <Share2 aria-hidden="true" /> : <Download aria-hidden="true" />}{primary}
        </Button>
      </DialogFooter>
    </>
  )
}
