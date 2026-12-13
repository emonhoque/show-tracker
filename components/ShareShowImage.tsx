'use client'

// The show card's image action (MAINT-08.2). It opens a preview of the finished picture before anything is saved or
// shared (FC-048, QA-002): choose a size, see the exact PNG (the whole flyer is drawn contained, never cropped), then
// Share or Download that same file, or Cancel. On a phone whose share sheet takes files, Share is the one action,
// because the sheet already offers Save Image (QA-010); elsewhere it is Download, and a refused share still downloads.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Download, RefreshCw, Share2 } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { createArtwork } from '@/lib/artwork/create'
import { ARTWORK_FORMATS, DEFAULT_ARTWORK_FORMAT, type ArtworkFormatId } from '@/lib/artwork/formats'
import { artworkFileName, artworkInput, type ArtworkSource } from '@/lib/artwork/input'
import { canShareImageFile, download, isPhone, shareOrDownload } from '@/lib/artwork/share'
import './share-show-image.css'

interface ShareShowImageProps {
  show: ArtworkSource
  className?: string
}

const FLYER_NOTE = 'The flyer could not be loaded, so the image shows the lineup instead.'
const noopSubscribe = () => () => {}

/** Share on a phone whose share sheet takes files, otherwise Download; Download during server rendering. */
function useShareable() {
  return useSyncExternalStore(noopSubscribe, canShareImageFile, () => false)
}

export function ShareShowImage({ show, className }: ShareShowImageProps) {
  const [open, setOpen] = useState(false)
  const shareable = useShareable()
  const verb = shareable ? 'Share' : 'Download'
  return (
    <>
      <ActionButton type="button" iconOnly="mobile" aria-label={`${verb} show image`} className={className} onClick={() => setOpen(true)}>
        {shareable ? <Share2 aria-hidden="true" /> : <Download aria-hidden="true" />}
        <span className="hidden sm:inline">{verb}</span>
      </ActionButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="form" className="show-artwork-dialog">
          {/* Mounted only while open: previews are made on demand and released on close. */}
          {open && <ShowArtworkPreview show={show} shareable={shareable} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

type Made = { blob: Blob; url: string; flyerFailed: boolean }

function ShowArtworkPreview({ show, shareable, onDone }: { show: ArtworkSource; shareable: boolean; onDone: () => void }) {
  const { showToast } = useToast()
  const [input] = useState(() => artworkInput(show))
  const [format, setFormat] = useState<ArtworkFormatId>(DEFAULT_ARTWORK_FORMAT)
  const [made, setMade] = useState<Partial<Record<ArtworkFormatId, Made>>>({})
  const [failed, setFailed] = useState<ArtworkFormatId | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [working, setWorking] = useState(false)
  const urls = useRef<string[]>([])
  const [phone] = useState(isPhone)

  const current = made[format]
  const size = ARTWORK_FORMATS.find((candidate) => candidate.id === format)!
  const fileName = artworkFileName(input.title, format)

  useEffect(() => {
    if (made[format]) return
    let live = true
    createArtwork(input, format).then(
      ({ blob, flyerFailed }) => {
        const url = URL.createObjectURL(blob)
        urls.current.push(url)
        if (live) {
          setFailed(null)
          setMade((previous) => ({ ...previous, [format]: { blob, url, flyerFailed } }))
        }
      },
      (error) => {
        console.error('Error generating show image:', error)
        if (live) setFailed(format)
      },
    )
    return () => { live = false }
  }, [format, input, made, attempt])

  useEffect(() => () => { for (const url of urls.current) URL.revokeObjectURL(url) }, [])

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
        <Button type="button" onClick={() => void deliver()} disabled={!current} loading={working}>
          {shareable ? <Share2 aria-hidden="true" /> : <Download aria-hidden="true" />}{primary}
        </Button>
      </DialogFooter>
    </>
  )
}
