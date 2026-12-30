import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { changedSince, GUIDE_TOPICS, recordHref, topicLabel, valueText, type AdminCorrection, type CorrectionValue } from '@/lib/corrections'

const isHttps = (text: string) => /^https:\/\/[^\s]+$/.test(text)
/** A web address without what every address has; the whole one is in the link. */
const shortLink = (href: string) => href.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')
/** Something a member sent as a link: opened in a new tab, told which site it goes to, never followed by the app. */
export function OutsideLink({ href }: { href: string }) {
  let host = ''
  try { host = new URL(href).hostname } catch { /* shown as text */ }
  return host && isHttps(href) ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="correction-link">{shortLink(href)}<span className="sr-only"> (opens {host} in a new tab)</span></a> : <>{href}</>
}

export function CorrectionValueText({ topic, value }: { topic: string; value: CorrectionValue | null }) {
  const text = valueText(value)
  if (!text) return <>Not set</>
  return <>{topic === 'color' && /^#[0-9a-f]{6}$/i.test(text) && <i aria-hidden="true" style={{ background: text }} />}{isHttps(text) ? <OutsideLink href={text} /> : text}</>
}

/** What is to be corrected: the field, its current value and the suggested one, and what changed since the member looked. */
export function CorrectionValues({ correction, withField = false, children }: { correction: AdminCorrection; withField?: boolean; children?: ReactNode }) {
  const { kind, topic, proposed, current, seen, other, state } = correction
  const words = proposed === null && current === null
  const otherHref = recordHref(kind, other)
  const guide = GUIDE_TOPICS.find(({ field }) => field === (proposed?.field ?? current?.field))
  const label = [topicLabel(kind, topic), guide?.label].filter(Boolean).join(': ')
  return (
    <dl className="correction-values">
      {withField ? <div><dt>Field</dt><dd>{label}</dd></div> : guide && <div><dt>Section</dt><dd>{guide.label}</dd></div>}
      {topic === 'duplicate' ? (
        <div><dt>Same as</dt><dd data-suggested="">{other ? <>{otherHref ? <Link href={otherHref} className="correction-link">{other.label}</Link> : other.label}{other.detail && `, ${other.detail}`}</> : proposed ? 'A deleted record' : 'See note'}</dd></div>
      ) : !words && (
        <>
          {/* Today's value next to a reviewed one says nothing about what it was then. */}
          {state === 'open' && <div><dt>Current</dt><dd><CorrectionValueText topic={topic} value={current} /></dd></div>}
          {state === 'open' && changedSince(correction) && <div><dt>When sent</dt><dd><CorrectionValueText topic={topic} value={seen} /></dd></div>}
          <div><dt>Suggested</dt><dd data-suggested="">{proposed ? <CorrectionValueText topic={topic} value={proposed} /> : 'See note'}</dd></div>
        </>
      )}
      {children}
    </dl>
  )
}
