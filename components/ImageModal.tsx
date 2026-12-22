'use client'

import { useEffect, useState, useCallback, useRef, type ReactElement } from 'react'
import Image from 'next/image'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog'
import { X, ChevronLeft, ChevronRight } from 'lucide-react'
import { TAP_SLOP, isOnPicture } from '@/lib/poster-zoom'

interface ImageModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  src: string
  alt: string
  images?: string[]
  trigger?: ReactElement
}

export function ImageModal({ open, onOpenChange, src, alt, images, trigger }: ImageModalProps) {
  const allImages = images && images.length > 0 ? images : [src]
  const [currentIndex, setCurrentIndex] = useState(0)
  const hasMultiple = allImages.length > 1

  const goNext = useCallback(() => {
    setCurrentIndex(i => (i + 1) % allImages.length)
  }, [allImages.length])

  const goPrev = useCallback(() => {
    setCurrentIndex(i => (i - 1 + allImages.length) % allImages.length)
  }, [allImages.length])

  // Reset index when the modal opens (state adjusted during render, not in an effect)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) setCurrentIndex(0)
  }

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = 'unset'
    }

    // Cleanup on unmount
    return () => {
      document.body.style.overflow = 'unset'
    }
  }, [open])

  // Keyboard navigation
  useEffect(() => {
    if (!open || !hasMultiple) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrev()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, hasMultiple, goNext, goPrev])

  // Touch swipe navigation
  const touchStartX = useRef<number | null>(null)
  const touchStartY = useRef<number | null>(null)

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY
  }, [])

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null || !hasMultiple) return
    const deltaX = e.changedTouches[0].clientX - touchStartX.current
    const deltaY = e.changedTouches[0].clientY - touchStartY.current
    touchStartX.current = null
    touchStartY.current = null

    // Only swipe if horizontal movement is dominant and exceeds threshold
    if (Math.abs(deltaX) > 50 && Math.abs(deltaX) > Math.abs(deltaY)) {
      if (deltaX < 0) goNext()
      else goPrev()
    }
  }, [hasMultiple, goNext, goPrev])

  // A press that starts outside the picture and does not travel closes (FT-0367). Outside means off the picture as it is drawn: the
  // empty sides of a picture shortened to fit the window are backdrop too. A drag that ends out there is not a click on it.
  const press = useRef<{ x: number; y: number } | null>(null)
  const handleClick = (e: React.MouseEvent<HTMLElement>) => {
    const start = press.current ?? { x: e.clientX, y: e.clientY }
    press.current = null
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP || isOnPicture(e.currentTarget.querySelector('img'), start.x, start.y)) return
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent 
        className="max-w-[95vw] max-h-[95vh] w-[95vw] h-[95vh] grid-rows-1 p-0 bg-transparent border-0 shadow-none"
        showCloseButton={false}
        onPointerDownOutside={(e) => {
          // Allow clicking outside to close
          e.preventDefault()
          onOpenChange(false)
        }}
      >
        <DialogTitle className="sr-only">
          {alt} - Click outside or press escape to close
        </DialogTitle>
        <DialogDescription className="sr-only">
          Image viewer for {alt}. Use the close button or press escape to close this modal.
        </DialogDescription>
        <div 
          className="relative w-full h-full flex items-center justify-center [--ring:#fff]"
          onPointerDown={(e) => { press.current = { x: e.clientX, y: e.clientY } }}
          onClick={handleClick}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Close button */}
          <button
            onClick={(e) => { e.stopPropagation(); onOpenChange(false) }}
            className="absolute top-4 right-4 z-10 inline-flex size-[var(--control-height)] items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
            aria-label="Close image"
          >
            <X className="size-6" />
          </button>

          {/* Previous button */}
          {hasMultiple && (
            <button
              onClick={(e) => { e.stopPropagation(); goPrev() }}
              className="absolute left-4 z-10 inline-flex size-[var(--control-height)] items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
              aria-label="Previous image"
            >
              <ChevronLeft className="size-6" />
            </button>
          )}

          {/* Next button */}
          {hasMultiple && (
            <button
              onClick={(e) => { e.stopPropagation(); goNext() }}
              className="absolute right-4 z-10 inline-flex size-[var(--control-height)] items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
              aria-label="Next image"
            >
              <ChevronRight className="size-6" />
            </button>
          )}

          {/* Counter */}
          {hasMultiple && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 bg-black/60 text-white text-sm px-3 py-1 rounded-full">
              {currentIndex + 1} / {allImages.length}
            </div>
          )}
          
          {/* Image */}
          <Image
            src={allImages[currentIndex]}
            alt={`${alt}${hasMultiple ? ` (${currentIndex + 1} of ${allImages.length})` : ''}`}
            width={800}
            height={600}
            className="max-w-full max-h-full object-contain rounded-lg"
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
