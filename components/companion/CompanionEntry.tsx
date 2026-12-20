import Link from 'next/link'
import { ChevronRight, MicVocal, Tent } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import './companion-entry.css'

/**
 * The one way into a day-of page (V2.1.6 consistency pass): Concert Day on a show, Festival Mode on a festival day and on the
 * festival's own page. The same icon tile, title, "Open" badge, note and button everywhere; only the words and the destination
 * differ. `flush` sits it on the foot of the show masthead instead of as its own card.
 */
export function CompanionEntry({
  kind,
  href,
  open,
  note,
  flush = false,
}: {
  kind: 'concert' | 'festival'
  href: string
  /** The day has opened (Concert Day opens the morning of the show). */
  open: boolean
  note: string
  flush?: boolean
}) {
  const festival = kind === 'festival'
  const Icon = festival ? Tent : MicVocal
  const name = festival ? 'Festival Mode' : 'Concert Day'
  return (
    <div className="companion-entry" data-open={open ? '' : undefined} data-flush={flush ? '' : undefined}>
      <span className="companion-entry-icon"><Icon aria-hidden="true" /></span>
      <div className="companion-entry-text">
        <p className="companion-entry-title">{name}{open && <Badge variant="success" dot>Open</Badge>}</p>
        <p className="companion-entry-note">{note}</p>
      </div>
      <Button asChild variant={open ? 'default' : 'outline'} className="companion-entry-button">
        <Link href={href}>Open {name}<ChevronRight aria-hidden="true" /></Link>
      </Button>
    </div>
  )
}
