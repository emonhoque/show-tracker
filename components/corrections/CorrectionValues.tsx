import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { changedSince, GUIDE_TOPICS, recordHref, valueText, type AdminCorrection, type CorrectionValue } from '@/lib/corrections'

const isHttps = (text: string) => /^https:\/\/[^\s]+$/.test(text)
/** Something a member sent as a link: opened in a new tab, told which site it goes to, never followed by the app. */
export function OutsideLink({ href }: { href: string }) {
  let host = ''
  try { host = new URL(href).hostname } catch { /* shown as text */ }
  return host && isHttps(href) ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="correction-link">{href}<span className="sr-only"> (opens {host} in a new tab)</span></a> : <>{href}</>
}

function Value({ topic, value }: { topic: string; value: CorrectionValue | null }) {
  const text = valueText(value)
  if (!text) return <>Nothing</>
  return <>{topic === 'color' && /^#[0-9a-f]{6}$/i.test(text) && <i aria-hidden="true" style={{ background: text }} />}{isHttps(text) ? <OutsideLink href={text} /> : text}</>
}

/** Today's value and the proposed one, and what changed since the member looked. */
export function CorrectionValues({ correction, children }: { correction: AdminCorrection; children?: ReactNode }) {
  const { kind, topic, proposed, current, seen, other } = correction
  const words = proposed === null && current === null
  const otherHref = recordHref(kind, other)
  const guide = GUIDE_TOPICS.find(({ field }) => field === (proposed?.field ?? current?.field))
  return (
    <dl className="correction-values">
      {topic === 'duplicate' ? (
        <div><dt>The same as</dt><dd>{other ? <>{otherHref ? <Link href={otherHref} className="correction-link">{other.label}</Link> : other.label}{other.detail && `, ${other.detail}`}</> : proposed ? 'A record that no longer exists' : 'Not said'}</dd></div>
      ) : !words && (
        <>
          {guide && <div><dt>About</dt><dd>{guide.label}</dd></div>}
          <div><dt>Today</dt><dd><Value topic={topic} value={current} /></dd></div>
          {changedSince(correction) && <div><dt>The member saw</dt><dd><Value topic={topic} value={seen} /></dd></div>}
          <div><dt>Proposed</dt><dd>{proposed ? <Value topic={topic} value={proposed} /> : 'Not said'}</dd></div>
        </>
      )}
      {children}
    </dl>
  )
}
