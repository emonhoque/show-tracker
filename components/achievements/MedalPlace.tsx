import type { CSSProperties } from 'react'
import { medalMark } from '@/lib/achievements/artwork'
import type { ProgressView } from '@/lib/achievements/present'

/** The empty place a medal will lie in, with the medal's own centre cut into it. */
export function MedalPlace({ artKey }: { artKey: string }) {
  const mark = medalMark(artKey)
  return mark && <svg className="cab-mark" viewBox="0 0 120 120" aria-hidden="true"><path d={mark} /></svg>
}

/** The ring that closes around a place as the member gets nearer. The count is always written beside it. */
export function ProgressRing({ progress }: { progress: ProgressView }) {
  const share = Math.min(100, (progress.current / progress.threshold) * 100)
  return (
    <svg className="cab-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="47" pathLength="100" />
      <circle className="cab-ring-on" cx="50" cy="50" r="47" pathLength="100" style={{ strokeDasharray: `${share.toFixed(2)} 100` } as CSSProperties} />
    </svg>
  )
}
