import { Fragment } from 'react'

/**
 * A short line of facts separated by dots ("64 min remaining · Ends 2:00 AM"). When it wraps on a narrow phone the piece that
 * moves to the next line starts there without a dot, so a dot is never left hanging at the end of a line or the start of one
 * (companion.css, .companion-metaline). The dots are decoration: a screen reader hears the pieces separated by a space.
 */
export function MetaLine({ parts, className }: { parts: readonly (string | null | undefined | false)[]; className?: string }) {
  const shown = parts.filter((part): part is string => Boolean(part))
  if (shown.length === 0) return null
  return (
    <span className={className ? `companion-metaline ${className}` : 'companion-metaline'}>
      <span className="companion-metaline-in">
        {shown.map((part, index) => (
          <Fragment key={index}>{index > 0 && ' '}<span>{part}</span></Fragment>
        ))}
      </span>
    </span>
  )
}
