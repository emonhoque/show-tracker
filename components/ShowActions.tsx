'use client'

import Link from 'next/link'
import { ArrowRight, Copy, Edit, Ellipsis, ExternalLink, Link2, ShoppingBag, Ticket, Trash2, Unlink } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import * as DropdownMenu from '@/components/ui/dropdown-menu'
import { ArtistsSeen } from '@/components/ArtistsSeen'
import { ExportToCalendar } from '@/components/ExportToCalendar'
import { ShareShowImage } from '@/components/ShareShowImage'
import { ticketAction } from '@/lib/tickets'
import type { Show } from '@/lib/types'

// Apple Music icon as SVG component

const AppleMusicIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 256 256" fill="currentColor">
    <g transform="translate(1.4065934065934016 1.4065934065934016) scale(2.81 2.81)">
      <circle cx="45" cy="45" r="45" fill="currentColor"/>
      <path d="M 63.574 17.51 c -0.195 0.018 -1.931 0.326 -2.14 0.368 l -24.029 4.848 l -0.009 0.002 c -0.627 0.132 -1.118 0.355 -1.498 0.674 c -0.458 0.384 -0.712 0.927 -0.808 1.561 c -0.02 0.135 -0.054 0.409 -0.054 0.813 c 0 0 0 24.55 0 30.074 c 0 0.703 -0.056 1.386 -0.532 1.967 c -0.476 0.582 -1.064 0.757 -1.754 0.896 c -0.523 0.106 -1.046 0.211 -1.57 0.317 c -1.985 0.4 -3.276 0.671 -4.446 1.125 c -1.118 0.433 -1.956 0.986 -2.623 1.686 c -1.323 1.386 -1.859 3.265 -1.675 5.026 c 0.157 1.502 0.833 2.94 1.994 4.002 c 0.784 0.719 1.763 1.264 2.917 1.496 c 1.197 0.24 2.472 0.157 4.336 -0.22 c 0.993 -0.2 1.922 -0.512 2.807 -1.035 c 0.876 -0.516 1.626 -1.206 2.212 -2.046 c 0.588 -0.842 0.968 -1.779 1.177 -2.773 c 0.216 -1.026 0.267 -1.954 0.267 -2.978 V 37.229 c 0 -1.397 0.395 -1.765 1.523 -2.039 c 0 0 19.973 -4.029 20.905 -4.211 c 1.3 -0.249 1.913 0.121 1.913 1.484 V 50.27 c 0 0.705 -0.007 1.419 -0.487 2.003 c -0.476 0.582 -1.064 0.757 -1.754 0.896 c -0.523 0.106 -1.046 0.211 -1.57 0.317 c -1.985 0.4 -3.276 0.671 -4.446 1.125 c -1.118 0.433 -1.956 0.986 -2.623 1.686 c -1.323 1.386 -1.907 3.265 -1.722 5.026 c 0.157 1.502 0.88 2.94 2.041 4.002 c 0.784 0.719 1.763 1.249 2.917 1.482 c 1.197 0.24 2.472 0.155 4.336 -0.22 c 0.993 -0.2 1.922 -0.499 2.807 -1.022 c 0.876 -0.517 1.626 -1.206 2.212 -2.046 c 0.588 -0.842 0.968 -1.779 1.177 -2.773 c 0.216 -1.026 0.225 -1.954 0.225 -2.978 V 19.634 C 65.604 18.251 64.874 17.398 63.574 17.51 z" fill="white"/>
    </g>
  </svg>
)

interface ShowActionsProps {
  show: Show
  isPast: boolean
  isAdmin?: boolean
  /** The show has a structured lineup (so the single Apple Music link is hidden). */
  hasLineup: boolean
  /** A past show with a lineup that the member marked Going: offers "Artists Seen" (MAINT-09). */
  canRecordArtists?: boolean
  /** Called after Artists Seen is saved. */
  onArtistsSeenSaved?: () => void
  loading?: boolean
  onCopyInfo: () => void
  onCopyLink: () => void
  onEdit?: (show: Show) => void
  onDuplicate?: () => void
  onAddMerch?: (show: Show) => void
  onDelete?: (showId: string) => void
  /** Opens the member's private ticket editor (upcoming shows only). */
  onEditTicket?: () => void
  /** The canonical show page; adds "Open show page" to the menu. Omit on the show page itself. */
  detailHref?: string
  /** Adds "Remove from group" to the menu. Passed only where the card is listed on its own series page. */
  onRemoveFromSeries?: (show: Show) => void
}

type ShowMenuProps = Omit<ShowActionsProps, 'hasLineup' | 'canRecordArtists' | 'onArtistsSeenSaved'> & {
  /** `top`: the card's mobile placement beside the title (MAINT-07.4), transparent until hovered. */
  placement?: 'row' | 'top'
}

/**
 * The card's overflow menu: management actions kept apart from the direct show
 * actions. One 44px icon-only trigger (horizontal ellipsis). Every item keeps
 * its own condition, so placement never changes what a member or an
 * administrator is offered.
 */
export function ShowActionsMenu({
  show, isPast, isAdmin = false, loading = false, placement = 'row',
  onCopyInfo, onCopyLink, onEdit, onDuplicate, onAddMerch, onDelete, onEditTicket, detailHref, onRemoveFromSeries,
}: ShowMenuProps) {
  return (
    <DropdownMenu.DropdownMenu>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <ActionButton type="button" iconOnly variant={placement === 'top' ? 'ghost' : 'outline'}
          className={placement === 'top' ? 'show-menu-trigger' : 'show-menu-trigger-row'} aria-label={'More options for ' + show.title}>
          <Ellipsis aria-hidden="true" />
        </ActionButton>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align={placement === 'top' ? 'end' : 'start'}>
        {detailHref && (
          <DropdownMenu.DropdownMenuItem asChild><Link href={detailHref}><ArrowRight />Open show page</Link></DropdownMenu.DropdownMenuItem>
        )}
        <DropdownMenu.DropdownMenuItem onSelect={onCopyInfo}><Copy />Copy info</DropdownMenu.DropdownMenuItem>
        <DropdownMenu.DropdownMenuItem onSelect={onCopyLink}><Link2 />Copy link</DropdownMenu.DropdownMenuItem>
        {onEditTicket && !isPast && <DropdownMenu.DropdownMenuItem onSelect={onEditTicket}><Ticket />Your ticket</DropdownMenu.DropdownMenuItem>}
        {onEdit && <DropdownMenu.DropdownMenuItem onSelect={() => onEdit(show)}><Edit />Edit</DropdownMenu.DropdownMenuItem>}
        {onDuplicate && !isPast && (
          <DropdownMenu.DropdownMenuItem onSelect={onDuplicate} disabled={loading}><Copy />Duplicate</DropdownMenu.DropdownMenuItem>
        )}
        {isPast && onAddMerch && (
          <DropdownMenu.DropdownMenuItem onSelect={() => onAddMerch(show)}><ShoppingBag />Add merch</DropdownMenu.DropdownMenuItem>
        )}
        {onRemoveFromSeries && (
          <DropdownMenu.DropdownMenuItem onSelect={() => onRemoveFromSeries(show)}><Unlink />Remove from group</DropdownMenu.DropdownMenuItem>
        )}
        {isAdmin && onDelete && (
          <DropdownMenu.DropdownMenuItem variant="destructive" onSelect={() => onDelete(show.id)}><Trash2 />Delete</DropdownMenu.DropdownMenuItem>
        )}
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  )
}

/**
 * The standard card action row (`.show-actions`): outbound links and the
 * calendar/share actions as 44px secondary ActionButtons, then the overflow
 * menu (ShowActionsMenu). On a phone-width show card the menu sits beside the
 * title instead (ShowCard renders it there and CSS hides this one). Used by
 * ShowCard and the dev-only UI Kit.
 */
export function ShowActions({ hasLineup, canRecordArtists = false, onArtistsSeenSaved, ...menu }: ShowActionsProps) {
  const { show, isPast } = menu
  // The one existing Tickets action, made context-sensitive by the member's own ticket status (Phase 4A).
  const tickets = isPast ? null : ticketAction(show, show.myTicket)
  return (
    <div className="show-actions">
      {tickets && (
        <ActionButton asChild>
          <a href={tickets.href} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{tickets.label}</a>
        </ActionButton>
      )}
      {!isPast && <ExportToCalendar show={show} />}
      <ShareShowImage show={show} />
      {isPast && canRecordArtists && <ArtistsSeen showId={show.id} lineupRevision={show.lineup_revision} needsReview={show.artistsSeenReview} onSaved={onArtistsSeenSaved} />}
      {show.google_photos_url && isPast && (
        <ActionButton asChild>
          <a href={show.google_photos_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Photos</a>
        </ActionButton>
      )}
      {!hasLineup && show.apple_music_url && (
        <ActionButton asChild>
          <a href={show.apple_music_url} target="_blank" rel="noopener noreferrer"><AppleMusicIcon className="size-4" />Apple Music</a>
        </ActionButton>
      )}
      <ShowActionsMenu {...menu} />
    </div>
  )
}
