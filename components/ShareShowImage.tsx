'use client'

import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import * as DropdownMenu from '@/components/ui/dropdown-menu'
import { useToast } from '@/components/ui/toast'
import { createArtwork } from '@/lib/artwork/create'
import { ARTWORK_FORMATS, type ArtworkFormatId } from '@/lib/artwork/formats'
import { artworkFileName, artworkInput, type ArtworkSource } from '@/lib/artwork/input'

interface ShareShowImageProps {
  show: ArtworkSource
  className?: string
}

const FLYER_NOTE = 'The flyer could not be loaded, so the image shows the lineup instead.'

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Phones get the share sheet when it accepts files; everyone else, and a failed share, gets a download. */
async function shareOrDownload(blob: Blob, name: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], name, { type: 'image/png' })
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  if (isMobile && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled'
    }
  }
  download(blob, name)
  return 'downloaded'
}

/** The card's Download action: choose a format, and the layout follows from the show. */
export function ShareShowImage({ show, className }: ShareShowImageProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const { showToast } = useToast()

  const create = async (format: ArtworkFormatId) => {
    setBusy(true)
    try {
      const input = artworkInput(show)
      const { blob, flyerFailed } = await createArtwork(input, format)
      const outcome = await shareOrDownload(blob, artworkFileName(input.title, format))
      if (outcome === 'downloaded') {
        showToast({ title: 'Image downloaded', description: flyerFailed ? FLYER_NOTE : 'The show image was saved to your downloads.', type: 'success', duration: flyerFailed ? 6000 : 3000 })
      } else if (outcome === 'shared' && flyerFailed) {
        showToast({ title: 'Flyer left out', description: FLYER_NOTE, type: 'info', duration: 6000 })
      }
    } catch (error) {
      console.error('Error generating show image:', error)
      showToast({ title: 'Download failed', description: 'Could not create the image. Try again.', type: 'error', duration: 5000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {/* The trigger stays focusable while working (a disabled button would drop keyboard focus). */}
      <DropdownMenu.DropdownMenu open={open} onOpenChange={(next) => setOpen(next && !busy)}>
        <DropdownMenu.DropdownMenuTrigger asChild>
          <ActionButton type="button" iconOnly="mobile" aria-label="Download show image" aria-busy={busy || undefined} className={className}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" />}
            <span className="hidden sm:inline">Download</span>
          </ActionButton>
        </DropdownMenu.DropdownMenuTrigger>
        <DropdownMenu.DropdownMenuContent align="start" className="min-w-56">
          <DropdownMenu.DropdownMenuLabel>Image format</DropdownMenu.DropdownMenuLabel>
          {ARTWORK_FORMATS.map((format) => (
            <DropdownMenu.DropdownMenuItem key={format.id} className="justify-between gap-6" onSelect={() => { void create(format.id) }}>
              {format.label}
              <span className="text-xs tabular-nums text-muted-foreground">{format.width} × {format.height}</span>
            </DropdownMenu.DropdownMenuItem>
          ))}
        </DropdownMenu.DropdownMenuContent>
      </DropdownMenu.DropdownMenu>
      <span role="status" className="sr-only">{busy ? 'Creating image…' : ''}</span>
    </>
  )
}
