'use client'

import { memo } from 'react'

interface StoryProgressProps {
  totalSlides: number
  activeIndex: number
  progress: number
}

/**
 * One segment per slide: earlier slides full, the current one filling, later ones empty. Decorative: the player
 * announces the position ("Slide 3 of 10") in its live region, so the bar itself is hidden from assistive technology.
 * Under reduced motion the fill steps instead of gliding (story.css).
 */
export const StoryProgress = memo(function StoryProgress({ totalSlides, activeIndex, progress }: StoryProgressProps) {
  return (
    <div className="story-progress" aria-hidden="true">
      {Array.from({ length: totalSlides }, (_, index) => (
        <span key={index} className="story-progress-track">
          <span
            className="story-progress-fill"
            style={{ transform: `scaleX(${index < activeIndex ? 1 : index === activeIndex ? progress : 0})` }}
          />
        </span>
      ))}
    </div>
  )
})
