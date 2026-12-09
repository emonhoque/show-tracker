'use client'

import { useState, useId } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { ChevronDown, Music, DollarSign, Users } from 'lucide-react'
import { ImageModal } from '@/components/ImageModal'
import { ExpenseList } from '@/components/ExpenseEditor'
import { formatMinorUnits, type MyShowStatus, type ShowCost } from '@/lib/costs'
import { PrivateValue } from '@/components/FinancialPrivacy'
import { showPath } from '@/lib/show-share'

interface ShowCostsCardProps {
  show: {
    id: string
    title: string
    date_time: string
    venue: string
    city: string
    poster_url?: string | null
    show_artists?: Array<{ artist: string; position: string; image_url?: string }>
    costs: ShowCost[]
    total_cents: number
    my_status: MyShowStatus
    rsvps: {
      going: string[]
      maybe: string[]
      not_going: string[]
    }
  }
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

export function ShowCostsCard({ show, isPast, onCostsChanged }: ShowCostsCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [costs, setCosts] = useState<ShowCost[]>(show.costs)
  const [posterOpen, setPosterOpen] = useState(false)
  const panelId = useId()

  // Resync local costs when the parent passes a new list (adjusted during render)
  const [prevShowCosts, setPrevShowCosts] = useState(show.costs)
  if (show.costs !== prevShowCosts) {
    setPrevShowCosts(show.costs)
    setCosts(show.costs)
  }

  const showDate = new Date(show.date_time)
  const dateStr = showDate.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
  const timeStr = showDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })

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
              className="relative z-10 ml-3 my-2.5 shrink-0 rounded-control overflow-hidden cursor-pointer hover:opacity-80 transition-opacity"
            >
              <Image
                src={show.poster_url}
                alt=""
                width={56}
                height={56}
                className="w-14 h-14 object-cover"
              />
            </button>
          )}
          <div className="flex-1 min-w-0 flex items-center gap-3 py-2.5 px-3">
            {!show.poster_url && (
              <div className="w-14 h-14 rounded-control bg-muted flex items-center justify-center shrink-0" aria-hidden="true">
                <Music className="w-6 h-6 text-muted-foreground" />
              </div>
            )}

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="font-semibold text-foreground">
                  <Link href={showPath(show.id)} className="relative z-10 hover:underline underline-offset-4">{show.title}</Link>
                </h3>
                {statusLabel && <Badge variant="outline">{statusLabel}</Badge>}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {dateStr} · {timeStr}
              </p>
              <p className="text-xs text-muted-foreground">
                {show.venue}, {show.city}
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
                <ChevronDown aria-hidden="true" className={`w-4 h-4 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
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
                  {headliners.map(a => (
                    <div key={a.artist} className="flex items-center gap-1.5 px-2 py-1 rounded-chip bg-primary/10 border border-primary/20">
                      {a.image_url ? (
                        <Image src={a.image_url} alt={a.artist} width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
                          <Music className="w-2.5 h-2.5 text-muted-foreground" />
                        </div>
                      )}
                      <span className="text-sm font-medium">{a.artist}</span>
                    </div>
                  ))}
                  {supports.map(a => (
                    <div key={a.artist} className="flex items-center gap-1.5 px-2 py-1 rounded-chip bg-muted/50 border border-border">
                      {a.image_url ? (
                        <Image src={a.image_url} alt={a.artist} width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
                          <Music className="w-2.5 h-2.5 text-muted-foreground" />
                        </div>
                      )}
                      <span className="text-sm text-muted-foreground">{a.artist}</span>
                    </div>
                  ))}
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
                  {attendees.map((name, index) => (
                    <Badge key={name + index} variant="success" className="rounded-full px-2 font-medium">
                      {name}
                    </Badge>
                  ))}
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
          </div>
        )}
      </div>

      {show.poster_url && (
        <ImageModal
          open={posterOpen}
          onOpenChange={setPosterOpen}
          src={show.poster_url}
          alt={`${show.title} poster`}
        />
      )}
    </>
  )
}
