'use client'

import { memo, useState, useId } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'

import { Badge, badgeVariants } from '@/components/ui/badge'
import { ChevronDown, Music, DollarSign, Users } from 'lucide-react'
import { ImageModal } from '@/components/ImageModal'
import { SmallShowArt } from '@/components/artwork/GeneratedShowArt'
import { ExpenseList } from '@/components/ExpenseEditor'
import { WholeFestivalExpenses } from '@/components/FestivalExpenses'
import { formatMinorUnits, type FestivalWithCosts, type MyShowStatus, type ShowCardArtist, type ShowCost, type ShowMemberRef } from '@/lib/costs'
import { PrivateValue } from '@/components/FinancialPrivacy'
import { showPath } from '@/lib/show-share'
import { formatDaysUntilShow, formatShowClock } from '@/lib/time'
import { artistPath, memberPath } from '@/lib/entities'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { useRemembered } from '@/lib/page-memory'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { showPlace, type VenuePlace } from '@/lib/place-label'
import { cn } from '@/lib/utils'

interface ShowCostsCardProps {
  show: {
    id: string
    title: string
    date_time: string
    time_local: string
    venue: string
    city: string
    venue_place?: VenuePlace | null
    poster_url?: string | null
    show_artists?: ShowCardArtist[]
    costs: ShowCost[]
    total_cents: number
    my_status: MyShowStatus
    rsvps: {
      going: ShowMemberRef[]
      maybe: ShowMemberRef[]
      not_going: ShowMemberRef[]
    }
  }
  /** The festival this show is a day of, when the member recorded expenses for the whole festival. */
  festival?: FestivalWithCosts
  isPast: boolean
  onCostsChanged: () => void
}

/**
 * What the member's own state is for a show that is not an attended or planned-to-attend one, so a
 * missed, undecided or RSVP-less show listed for its expenses is not mistaken for an attended show.
 * A Going show shows no label: past Going is attended, upcoming Going is the plan.
 */
export function showStatusLabel(isPast: boolean, status: MyShowStatus): string | null {
  if (status === 'going') return null
  if (isPast) return 'Didn’t go'
  if (status === 'maybe') return 'Maybe'
  if (status === 'not_going') return 'Not going'
  return 'No RSVP'
}

/** "Fri, Jul 10, 2026". Made once: a formatter costs far more than the date it writes. */
const ROW_DATE = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * One billed artist on an expanded card (UX-B). An artist with an identity opens its profile through the same route the
 * lineup uses; an entry with none stays the plain chip it was. The chip keeps its colours and artwork either way, and sits
 * inside the expanded panel, outside the row's click layer, so it never expands, collapses or edits anything.
 */
function ArtistChip({ artist, headliner }: { artist: ShowCardArtist; headliner: boolean }) {
  const tone = headliner ? 'bg-primary/10 border border-primary/20' : 'bg-muted/50 border border-border'
  const chip = cn('flex items-center gap-1.5 px-2 py-1 rounded-chip', tone)
  const content = (
    <>
      {artist.image_url ? (
        <Image src={artist.image_url} alt="" width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
      ) : (
        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
          <Music aria-hidden="true" className="w-2.5 h-2.5 text-muted-foreground" />
        </div>
      )}
      <span className={headliner ? 'text-sm font-medium' : 'text-sm text-muted-foreground'}>{artist.artist}</span>
    </>
  )
  return typeof artist.artist_id === 'string' && UUID.test(artist.artist_id)
    ? (
      <Link href={artistPath({ id: artist.artist_id, slug: artist.artist_slug })} className={cn(chip, 'transition-colors', headliner ? 'hover:bg-primary/20' : 'hover:bg-accent')} prefetch={false}>
        {content}
      </Link>
    )
    : <div className={chip}>{content}</div>
}

/** A Going name. A member account opens its community profile, the viewer's own included; an unclaimed historical name has none. */
function AttendeeChip({ member }: { member: ShowMemberRef }) {
  const chip = cn(badgeVariants({ variant: 'success' }), 'rounded-full px-2 font-medium')
  return member.userId
    ? (
      <Link href={memberPath({ userId: member.userId, username: member.username })} className={cn(chip, 'min-h-6 transition-colors hover:bg-success/25')} prefetch={false}>
        {member.displayName}
      </Link>
    )
    : <Badge variant="success" className="rounded-full px-2 font-medium">{member.displayName}</Badge>
}

/** A row draws again only when its own show changed: a long year adds its rows a few at a time. */
export const ShowCostsCard = memo(function ShowCostsCard({ show, festival, isPast, onCostsChanged }: ShowCostsCardProps) {
  const [expanded, setExpanded] = useRemembered(`costs:${show.id}`, false)
  const [costs, setCosts] = useState<ShowCost[]>(show.costs)
  const [posterOpen, setPosterOpen] = useState(false)
  const posterMounted = useOnceOpen(posterOpen)
  const panelId = useId()

  // Resync local costs when the parent passes a new list (adjusted during render)
  const [prevShowCosts, setPrevShowCosts] = useState(show.costs)
  if (show.costs !== prevShowCosts) {
    setPrevShowCosts(show.costs)
    setCosts(show.costs)
  }

  // The venue's date and the time as entered, as on the show cards: never the viewer's time zone.
  const dateStr = ROW_DATE.format(new Date(show.date_time))
  const timeStr = formatShowClock(show.date_time, show.time_local)

  const totalCents = costs.reduce((acc, cost) => acc + cost.amount_minor, 0)

  // One saved editing session (MAINT-19A) refreshes the totals once, not per expense.
  const handleCostsSaved = (saved: ShowCost[]) => {
    setCosts(saved)
    onCostsChanged()
  }

  const headliners = show.show_artists?.filter(a => a.position === 'Headliner') || []
  const supports = show.show_artists?.filter(a => a.position !== 'Headliner') || []
  const attendees = show.rsvps?.going || []
  const statusLabel = showStatusLabel(isPast, show.my_status)

  return (
    <>
      <div className="cost-show-card focus-inset-stack bg-card rounded-card border border-border overflow-hidden">
        {/* The row opens the details anywhere on it: the chevron button below stretches over the row (its ::after), and the
            poster button and the title link sit above that layer. Neither is nested inside another control. */}
        <div className="relative flex items-center hover:bg-muted/30 transition-colors">
          {show.poster_url && (
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              aria-label={`View poster for ${show.title}`}
              className="relative z-10 ml-3 my-2.5 max-[360px]:ml-2 shrink-0 rounded-control overflow-hidden cursor-pointer hover:opacity-80 transition-opacity"
            >
              <Image
                src={show.poster_url}
                alt=""
                width={56}
                height={56}
                className="w-14 h-14 max-[360px]:w-11 max-[360px]:h-11 object-cover"
              />
            </button>
          )}
          <div className="flex-1 min-w-0 flex items-center gap-3 max-[360px]:gap-2 py-2.5 px-3 max-[360px]:px-2">
            {!show.poster_url && (
              <div className="w-14 h-14 max-[360px]:w-11 max-[360px]:h-11 rounded-control overflow-hidden shrink-0" aria-hidden="true">
                <SmallShowArt id={show.id} title={show.title} />
              </div>
            )}

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="min-w-0 font-semibold text-foreground wrap-anywhere">
                  <Link href={showPath(show.id)} className="relative z-10 hover:underline underline-offset-4" prefetch={false}>{show.title}</Link>
                </h3>
                {statusLabel && <Badge variant="outline">{statusLabel}</Badge>}
                {/* The countdown the show page's masthead carries, for a show the member is going to (the others have their label). */}
                {!isPast && show.my_status === 'going' && <Badge variant="info">{formatDaysUntilShow(show.date_time)}</Badge>}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {dateStr}{timeStr && ` · ${timeStr}`}
              </p>
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {show.venue}, {showPlace(show)}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {totalCents > 0 && (
                <span className="text-sm font-medium text-muted-foreground">
                  <PrivateValue size="sm">{formatMinorUnits(totalCents)}</PrivateValue>
                </span>
              )}
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                aria-expanded={expanded}
                aria-controls={panelId}
                aria-label={`Details and expenses for ${show.title}`}
                className="cursor-pointer rounded-control p-1.5 text-muted-foreground after:absolute after:inset-0"
              >
                <ChevronDown aria-hidden="true" className={`w-4 h-4 transition-transform duration-(--motion-base) motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {expanded && (
          <div id={panelId} className="border-t border-border">
            {/* Artists */}
            {show.show_artists && show.show_artists.length > 0 && (
              <div className="px-4 py-3 border-b border-border">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                  <Music className="w-3.5 h-3.5" />
                  Artists
                </div>
                <div className="flex flex-wrap gap-2">
                  {headliners.map(a => <ArtistChip key={a.artist} artist={a} headliner />)}
                  {supports.map(a => <ArtistChip key={a.artist} artist={a} headliner={false} />)}
                </div>
              </div>
            )}

            {/* Attendees */}
            {attendees.length > 0 && (
              <div className="px-4 py-3 border-b border-border">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                  <Users className="w-3.5 h-3.5" />
                  {isPast ? 'Who went' : 'Who’s going'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {attendees.map((member, index) => <AttendeeChip key={(member.userId ?? member.displayName) + index} member={member} />)}
                </div>
              </div>
            )}

            {/* Expenses */}
            <div className="px-4 py-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                <DollarSign className="w-3.5 h-3.5" />
                Expenses
                {totalCents > 0 && (
                  <span className="ml-auto text-sm font-semibold text-foreground">
                    <PrivateValue size="sm">{formatMinorUnits(totalCents)}</PrivateValue>
                  </span>
                )}
              </div>

              <ExpenseList showId={show.id} costs={costs} onChange={handleCostsSaved} />
            </div>

            {festival && festival.costs.length > 0 && (
              <div className="px-4 py-3 border-t border-border">
                <WholeFestivalExpenses series={{ id: festival.series_id, slug: festival.slug, name: festival.name }} costs={festival.costs} />
              </div>
            )}
          </div>
        )}
      </div>

      {show.poster_url && posterMounted && (
        <ImageModal
          open={posterOpen}
          onOpenChange={setPosterOpen}
          src={show.poster_url}
          alt={`${show.title} poster`}
        />
      )}
    </>
  )
})
