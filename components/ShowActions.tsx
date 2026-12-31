'use client'

import { Fragment, useState } from 'react'
import Link from '@/components/PressLink'
import { ArrowRight, CalendarClock, CalendarPlus, Copy, CopyPlus, Edit, Ellipsis, ExternalLink, Images, Link2, ListMusic, Megaphone, MessageCircleWarning, ShoppingBag, Ticket, Trash2, Unlink } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import * as DropdownMenu from '@/components/ui/dropdown-menu'
import { AnnounceShowDialog } from '@/components/AnnounceShowDialog'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { ArtistsSeen } from '@/components/ArtistsSeen'
import { CorrectionDialog, REPORT_LABEL } from '@/components/corrections/ReportCorrection'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { AddToCalendarDialog, ExportToCalendar } from '@/components/ExportToCalendar'
import { ShareShowImage } from '@/components/ShareShowImage'
import { goesAhead } from '@/lib/show-lifecycle'
import { ticketAction } from '@/lib/tickets'
import { offersSelfDelete } from '@/lib/show-self-delete'
import { useAnnouncementsAvailable } from '@/lib/hooks/use-announcements-available'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import type { Show } from '@/lib/types'

interface ShowActionsProps {
  show: Show
  isPast: boolean
  /** Full administrators: postponing and cancelling. */
  isAdmin?: boolean
  /** Whoever may move any show into the recycling bin. */
  mayRecycle?: boolean
  /** The show has a structured lineup (so the single Apple Music link is hidden). */
  hasLineup: boolean
  /** A past show with a lineup that the member marked Going: offers "Artists Seen" (MAINT-09). */
  canRecordArtists?: boolean
  /** Called after Artists Seen is saved. */
  onArtistsSeenSaved?: () => void
  /**
   * The card's action bar (FT-0376): the same actions as icon buttons beside the member's answer, each with its name for
   * assistive technology and as a tooltip. "Artists Seen" keeps its words. Off, the labelled row of the show page.
   */
  bar?: boolean
  /** Leaves the overflow menu out (a collapsed Compact row, which has never had it). */
  withoutMenu?: boolean
  loading?: boolean
  onCopyInfo: () => void
  /** Copies the lineup as text; omitted for a show with no lineup. */
  onCopyLineup?: () => void
  onCopyLink: () => void
  onEdit?: (show: Show) => void
  /** Administrators: postpone, cancel, reschedule or restore the show (FT-0293). */
  onChangeStatus?: (show: Show) => void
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

type ShowMenuProps = Omit<ShowActionsProps, 'hasLineup' | 'canRecordArtists' | 'onArtistsSeenSaved' | 'bar' | 'withoutMenu'> & {
  /** `top`: the card's mobile placement beside the title (MAINT-07.4), transparent until hovered. */
  placement?: 'row' | 'top'
}

/**
 * The card's overflow menu: management actions kept apart from the direct show
 * actions. One 44px icon-only trigger (horizontal ellipsis). Every item keeps
 * its own condition, so placement never changes what a member or an
 * administrator is offered.
 *
 * Four groups with a line between them (FT-0370): your evening, share, change, remove. An empty group leaves no line.
 */
export function ShowActionsMenu({
  show, isPast, isAdmin = false, mayRecycle = isAdmin, loading = false, placement = 'row',
  onCopyInfo, onCopyLineup, onCopyLink, onEdit, onChangeStatus, onDuplicate, onAddMerch, onDelete, onEditTicket, detailHref, onRemoveFromSeries,
}: ShowMenuProps) {
  const { DropdownMenuItem: Item } = DropdownMenu
  const [open, setOpen] = useState(false)
  const [calendar, setCalendar] = useState(false)
  const calendarMounted = useOnceOpen(calendar)
  const [correcting, setCorrecting] = useState(false)
  const merch = useFeature('merch'), corrections = useAvailable('corrections')
  const [announcing, setAnnouncing] = useState(false)
  // The items are made for an open menu only: a list has a menu on every card. Closing keeps them until the exit has played.
  const mounted = useOnceOpen(open)
  const announce = useAnnouncementsAvailable(mounted && isAdmin && !isPast && goesAhead(show))
  const groups = !mounted ? [] : [
    { name: 'Your evening', items: [
      detailHref && <Item key="open" asChild><Link href={detailHref}><ArrowRight />Open show page</Link></Item>,
      onEditTicket && !isPast && <Item key="ticket" onSelect={onEditTicket}><Ticket />Your ticket</Item>,
      onAddMerch && merch && isPast && <Item key="merch" onSelect={() => onAddMerch(show)}><ShoppingBag />Add merch</Item>,
    ] },
    { name: 'Share', items: [
      // On a card only: the show page has its own Calendar button (FT-0398).
      detailHref && !isPast && goesAhead(show) && <Item key="calendar" onSelect={() => setCalendar(true)}><CalendarPlus />Add to calendar</Item>,
      <Item key="info" onSelect={onCopyInfo}><Copy />Copy info</Item>,
      <Item key="link" onSelect={onCopyLink}><Link2 />Copy link</Item>,
      onCopyLineup && <Item key="lineup" onSelect={onCopyLineup}><ListMusic />Copy lineup</Item>,
      announce && <Item key="announce" onSelect={() => setAnnouncing(true)}><Megaphone />Announce on Discord</Item>,
    ] },
    { name: 'Change', items: [
      onEdit && <Item key="edit" onSelect={() => onEdit(show)}><Edit />Edit show</Item>,
      onChangeStatus && isAdmin && <Item key="status" onSelect={() => onChangeStatus(show)}><CalendarClock />{goesAhead(show) ? 'Postpone or cancel' : 'Change status'}</Item>,
      onDuplicate && !isPast && <Item key="duplicate" onSelect={onDuplicate} disabled={loading}><CopyPlus />Duplicate</Item>,
      onRemoveFromSeries && <Item key="group" onSelect={() => onRemoveFromSeries(show)}><Unlink />Remove from group</Item>,
      corrections && <Item key="correction" onSelect={() => setCorrecting(true)}><MessageCircleWarning />{REPORT_LABEL}</Item>,
    ] },
    // Whoever may recycle shows always; the member who added the show only while the 60-minute window the server reported is open
    // (FT-0058). Each reads what its own confirmation says: only an administrator can take a show back out of the bin.
    { name: 'Remove', items: [
      onDelete && (mayRecycle || offersSelfDelete(show)) && (
        <Item key="delete" variant="destructive" onSelect={() => onDelete(show.id)}><Trash2 />{mayRecycle ? 'Move to recycling bin' : 'Delete show'}</Item>
      ),
    ] },
  ].filter((group) => group.items.some(Boolean))
  return (
    <>
    <DropdownMenu.DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <ActionButton type="button" iconOnly variant={placement === 'top' ? 'ghost' : 'outline'}
          className={placement === 'top' ? 'show-menu-trigger' : 'show-menu-trigger-row'} aria-label={'More options for ' + show.title}>
          <Ellipsis aria-hidden="true" />
        </ActionButton>
      </DropdownMenu.DropdownMenuTrigger>
      {mounted && <DropdownMenu.DropdownMenuContent align={placement === 'top' ? 'end' : 'start'}>
        {groups.map((group, index) => (
          <Fragment key={group.name}>
            {index > 0 && <DropdownMenu.DropdownMenuSeparator />}
            <DropdownMenu.DropdownMenuGroup aria-label={group.name}>{group.items}</DropdownMenu.DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenu.DropdownMenuContent>}
    </DropdownMenu.DropdownMenu>
    {calendarMounted && <AddToCalendarDialog show={show} open={calendar} onOpenChange={setCalendar} />}
    {announcing && <AnnounceShowDialog show={show} onClose={() => setAnnouncing(false)} />}
    {correcting && <CorrectionDialog kind="show" id={show.id} name={show.title} onEdit={onEdit && (() => onEdit(show))} onClose={() => setCorrecting(false)} />}
    </>
  )
}

/**
 * The standard card action row (`.show-actions`): outbound links and the
 * share actions as 44px secondary ActionButtons, then the overflow menu
 * (ShowActionsMenu); the calendar is a button on the show page and an item of the menu on a card. On a phone-width show card the menu sits beside the
 * title instead (ShowCard renders it there and CSS hides this one). Used by
 * ShowCard (as its `bar`), the show page and the dev-only UI Kit.
 */
export function ShowActions({ hasLineup, canRecordArtists = false, onArtistsSeenSaved, bar = false, withoutMenu = false, ...menu }: ShowActionsProps) {
  const { show, isPast } = menu
  // The one existing Tickets action, made context-sensitive by the member's own ticket status (Phase 4A).
  const mobile = useIsMobileDevice()
  // Nothing is sold for a show that does not take place as planned; a member who has a ticket still gets to it.
  const goes = goesAhead(show)
  const tickets = isPast || (!goes && show.myTicket?.status !== 'secured') ? null : ticketAction(show, show.myTicket, { mobile })
  const named = (name: string) => (bar ? { 'aria-label': name, title: name } : { title: name })
  const photos = isPast ? show.google_photos_url : null
  const music = hasLineup ? null : show.apple_music_url
  // How many buttons share the row: the show page's header decides from it when the labels give way to icons.
  const count = [tickets, !isPast && goes, true, isPast && canRecordArtists, photos, music, !withoutMenu].filter(Boolean).length
  return (
    <div className="show-actions" data-bar={bar ? '' : undefined} data-count={bar ? undefined : count}>
      {tickets && (
        <ActionButton asChild iconOnly={bar}>
          <a href={tickets.href} target="_blank" rel="noopener noreferrer" {...named(tickets.label)}>
            {bar ? <Ticket aria-hidden="true" /> : <><ExternalLink aria-hidden="true" className="show-action-out" /><Ticket aria-hidden="true" className="show-action-ticket" /><span className="show-action-label">{tickets.label}</span></>}
          </a>
        </ActionButton>
      )}
      {!isPast && goes && !bar && <ExportToCalendar show={show} />}
      <ShareShowImage show={show} iconOnly={bar} />
      {isPast && canRecordArtists && <ArtistsSeen showId={show.id} lineupRevision={show.lineup_revision} needsReview={show.artistsSeenReview} onSaved={onArtistsSeenSaved} />}
      {photos && (
        <ActionButton asChild iconOnly={bar}>
          <a href={photos} target="_blank" rel="noopener noreferrer" {...named('Photos')}>
            {bar ? <Images aria-hidden="true" /> : <><Images aria-hidden="true" /><span className="show-action-label">Photos</span></>}
          </a>
        </ActionButton>
      )}
      {music && (
        <ActionButton asChild iconOnly={bar}>
          <a href={music} target="_blank" rel="noopener noreferrer" {...named('Apple Music')}><AppleMusicIcon className="size-4" />{!bar && <span className="show-action-label">Apple Music</span>}</a>
        </ActionButton>
      )}
      {!withoutMenu && <ShowActionsMenu {...menu} />}
    </div>
  )
}
