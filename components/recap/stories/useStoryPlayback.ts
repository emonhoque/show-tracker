'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StorySlide } from './types'
import { DEFAULT_SLIDE_DURATION } from './types'

interface UseStoryPlaybackOptions {
  slides: readonly StorySlide[]
  initialSlideIndex?: number
  /** While true the clock stands still (the member paused, is holding the slide, or the page is hidden). */
  paused: boolean
}

export interface StoryPlayback {
  activeIndex: number
  /** 0 to 1 through the current slide. */
  progress: number
  totalSlides: number
  /** True once the last slide has played to its end; playback then stops instead of closing the story. */
  ended: boolean
  next: () => void
  prev: () => void
  goTo: (index: number) => void
}

const TICK_MS = 50

/**
 * Story playback: one interval clock per slide, measuring elapsed time so a pause resumes exactly where it stopped.
 * Every navigation resets the clock, and every timer is cleared on change and on unmount, so a slide can never be
 * skipped twice or advance after the story closes.
 */
export function useStoryPlayback({ slides, initialSlideIndex = 0, paused }: UseStoryPlaybackOptions): StoryPlayback {
  const last = Math.max(slides.length - 1, 0)
  const [activeIndex, setActiveIndex] = useState(() => Math.min(Math.max(initialSlideIndex, 0), last))
  const [progress, setProgress] = useState(0)
  const [ended, setEnded] = useState(false)
  const elapsed = useRef(0)

  const goTo = useCallback((index: number) => {
    if (index < 0 || index > last) return
    elapsed.current = 0
    setProgress(0)
    setEnded(false)
    setActiveIndex(index)
  }, [last])

  const next = useCallback(() => goTo(activeIndex + 1), [activeIndex, goTo])
  const prev = useCallback(() => goTo(activeIndex - 1), [activeIndex, goTo])

  useEffect(() => {
    if (paused || ended || slides.length === 0) return
    const duration = slides[activeIndex]?.durationMs ?? DEFAULT_SLIDE_DURATION
    let previous = Date.now()
    const timer = setInterval(() => {
      const now = Date.now()
      elapsed.current += now - previous
      previous = now
      if (elapsed.current < duration) {
        setProgress(elapsed.current / duration)
        return
      }
      clearInterval(timer)
      elapsed.current = 0
      if (activeIndex < last) {
        setProgress(0)
        setActiveIndex(activeIndex + 1)
      } else {
        setProgress(1)
        setEnded(true)
      }
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [activeIndex, ended, last, paused, slides])

  return { activeIndex, progress, totalSlides: slides.length, ended, next, prev, goTo }
}
