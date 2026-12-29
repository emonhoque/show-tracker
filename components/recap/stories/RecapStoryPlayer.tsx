'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Check, ChevronLeft, ChevronRight, Copy, Pause, Play, RotateCcw, Share2, X } from 'lucide-react'
import { useTheme } from '@/components/ThemeProvider'
import { Button } from '@/components/ui/button'
import { closesWithBack } from '@/lib/back-closes'
import { useCopy } from '@/lib/hooks/use-copy'
import { useCanShare, useMediaQuery } from '@/lib/hooks/browser-state'
import { defaultThemeId } from '@/lib/theme-registry'
import type { RecapStoryPlayerProps } from './types'
import { buildRecapSlides, formatRecapSummary } from './buildRecapSlides'
import { storyColors } from './storyColors'
import { useStoryPlayback } from './useStoryPlayback'
import { StoryProgress } from './StoryProgress'
import { StorySlideView } from './StorySlideView'
import './story.css'

const SWIPE_PX = 48
const TAP_MS = 280

/**
 * The Recap story (Phase 8): a full-screen dialog that plays the member's year slide by slide.
 *
 * Controls: Previous, Pause or Play, Next and Close buttons (always visible, 44px, named); tap the left third or the
 * rest of the slide, swipe left or right, swipe down to close, press and hold to pause; arrow keys, Space (next),
 * K (pause or play) and Escape (close). It pauses while the page is hidden. Under reduced motion it opens paused and
 * without entrance or progress animation; Play still auto-advances for those who want it. Playback stops on the last
 * slide rather than closing. Radix supplies the focus trap, scroll lock and Escape; focus returns to the opener.
 */
export function RecapStoryPlayer({ recap, onClose, initialSlideIndex = 0 }: RecapStoryPlayerProps) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const shareSupported = useCanShare()
  const slides = useMemo(() => buildRecapSlides(recap), [recap])
  // From the same recap as the slides, so the colours are always those of the year being told.
  const themeId = useTheme().preferences.theme_id ?? defaultThemeId
  const colors = useMemo(() => storyColors(recap.year, themeId), [recap.year, themeId])
  const [userPaused, setUserPaused] = useState(reducedMotion)
  const [holding, setHolding] = useState(false)
  const [hidden, setHidden] = useState(false)
  const copy = useCopy()
  const [copied, setCopied] = useState(false)
  const nextRef = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const pointer = useRef<{ x: number; y: number; t: number; id: number } | null>(null)

  const { activeIndex, progress, totalSlides, ended, next, prev, goTo } = useStoryPlayback({
    slides,
    initialSlideIndex,
    paused: userPaused || holding || hidden,
  })
  const slide = slides[activeIndex]
  const isFirst = activeIndex === 0
  const isLast = activeIndex === totalSlides - 1
  const playing = !userPaused && !ended

  // Reduced motion reported after mount (the media query resolves on the client) opens the story paused.
  const [motionSeen, setMotionSeen] = useState(reducedMotion)
  if (reducedMotion !== motionSeen) {
    setMotionSeen(reducedMotion)
    if (reducedMotion) setUserPaused(true)
  }

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const goNext = useCallback(() => (isLast ? onClose() : next()), [isLast, next, onClose])
  const togglePlay = useCallback(() => {
    if (ended) { goTo(0); setUserPaused(false); return }
    setUserPaused((value) => !value)
  }, [ended, goTo])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const onControl = (event.target as HTMLElement).closest('button, a')
    if (event.key === 'ArrowRight') { event.preventDefault(); goNext() }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); prev() }
    else if ((event.key === 'k' || event.key === 'K') && !event.metaKey && !event.ctrlKey) { event.preventDefault(); togglePlay() }
    else if (event.key === ' ' && !onControl) { event.preventDefault(); goNext() }
  }

  // Pointer gestures on the slide stage: hold pauses, a short tap steps by side, a swipe steps or closes.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    pointer.current = { x: event.clientX, y: event.clientY, t: Date.now(), id: event.pointerId }
    setHolding(true)
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointer.current
    pointer.current = null
    setHolding(false)
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) { if (dx < 0) goNext(); else prev(); return }
    if (dy > SWIPE_PX * 2 && Math.abs(dy) > Math.abs(dx)) { onClose(); return }
    if (Date.now() - start.t > TAP_MS || Math.abs(dx) > 10 || Math.abs(dy) > 10) return
    const box = event.currentTarget.getBoundingClientRect()
    if (event.clientX - box.left < box.width / 3) prev()
    else goNext()
  }
  const onPointerCancel = () => { pointer.current = null; setHolding(false) }

  const handleCopy = async () => {
    if (await copy(formatRecapSummary(recap), 'Summary')) setCopied(true)
  }
  const handleShare = async () => {
    try {
      await navigator.share({
        title: recap.year === 'all' ? 'My all-time concert recap' : `My ${recap.year} concert recap`,
        text: formatRecapSummary(recap),
      })
    } catch {
      // The member dismissed the share sheet.
    }
  }

  if (!slide) return null

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="story-overlay" />
        <DialogPrimitive.Content
          ref={closesWithBack}
          className="story-frame"
          style={colors}
          data-tone={slide.tone}
          data-reduced-motion={reducedMotion ? '' : undefined}
          aria-describedby="story-help"
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            event.preventDefault()
            nextRef.current?.focus()
          }}
          onCloseAutoFocus={(event) => {
            const target = opener.current
            if (!target?.isConnected) return
            event.preventDefault()
            target.focus()
          }}
        >
          <span className="status-bar-edge" aria-hidden="true" />
          <DialogPrimitive.Title className="sr-only">
            {recap.year === 'all' ? 'Your all-time recap story' : `Your ${recap.year} recap story`}
          </DialogPrimitive.Title>
          <p id="story-help" className="sr-only">
            Use Previous and Next, or the left and right arrow keys, to move between slides. K pauses or plays. Escape closes.
          </p>
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            Slide {activeIndex + 1} of {totalSlides}: {slide.srText}
          </p>

          <div className="story-top">
            <StoryProgress totalSlides={totalSlides} activeIndex={activeIndex} progress={progress} />
            <div className="story-toolbar">
              <span className="story-counter" aria-hidden="true">{activeIndex + 1} / {totalSlides}</span>
              <Button
                variant="ghost"
                size="icon"
                className="story-control"
                onClick={togglePlay}
                aria-label={ended ? 'Replay story' : playing ? 'Pause story' : 'Play story'}
              >
                {ended ? <RotateCcw aria-hidden="true" /> : playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </Button>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon" className="story-control" aria-label="Close story">
                  <X aria-hidden="true" />
                </Button>
              </DialogPrimitive.Close>
            </div>
          </div>

          <div
            className="story-stage"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={onPointerCancel}
          >
            <div key={slide.id} className="story-stage-inner">
              <StorySlideView slide={slide} />
            </div>
          </div>

          <div className="story-bottom">
            {slide.kind === 'outro' && (
              <div className="story-share">
                <Button className="story-share-button" onClick={handleCopy}>
                  {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copied ? 'Copied' : 'Copy summary'}
                </Button>
                {shareSupported && (
                  <Button className="story-share-button" onClick={handleShare}>
                    <Share2 aria-hidden="true" />
                    Share
                  </Button>
                )}
              </div>
            )}
            <div className="story-nav">
              <Button variant="ghost" className="story-control story-nav-button" onClick={prev} disabled={isFirst}>
                <ChevronLeft aria-hidden="true" />
                Previous
              </Button>
              <Button ref={nextRef} variant="ghost" className="story-control story-nav-button" onClick={goNext}>
                {isLast ? 'Done' : 'Next'}
                {!isLast && <ChevronRight aria-hidden="true" />}
              </Button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
