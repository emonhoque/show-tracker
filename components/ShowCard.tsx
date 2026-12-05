'use client'

import { useState, useEffect, useRef } from 'react'
import { Show, RSVPSummary } from '@/lib/types'
import { formatUserTime, formatDaysUntilShow } from '@/lib/time'
import { ShowPoster } from '@/components/ShowPoster'
import { cn } from '@/lib/utils'
import { ShowLineup } from '@/components/ShowLineup'
import { useToast } from '@/components/ui/toast'
import { ShowRsvp } from '@/components/ShowRsvp'
import { ShowActions } from '@/components/ShowActions'
import { ShowAttendance } from '@/components/ShowAttendance'
import { isCompactCardSurfaceClick } from '@/lib/compact-show-card'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { TicketQuestion, type TicketAnswer } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { noTicket, type MyTicket } from '@/lib/tickets'

interface ShowCardProps {
  show: Show
  isPast: boolean
  rsvps: RSVPSummary
  isAdmin?: boolean
  onEdit?: (show: Show) => void
  onDelete?: (showId: string) => void
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onDuplicate?: (show: Show) => void
  onAddMerch?: (show: Show) => void
  /** Called with the member's stored ticket record after the question or the editor saves it. */
  onTicketUpdate?: (ticket: MyTicket) => void | Promise<void>
  compact?: boolean
}

export function ShowCard({ show, isPast, rsvps, isAdmin = false, onEdit, onDelete, onRSVPUpdate, onDuplicate, onAddMerch, onTicketUpdate, compact }: ShowCardProps) {
  const [loading, setLoading] = useState(false)
  // Opened only by selecting Going in this session (never because a Going RSVP already exists) and only while
  // the member's question is still unresolved. Resolution is stored by the server, not here.
  const [questionOpen, setQuestionOpen] = useState(false)
  const [ticketEditorOpen, setTicketEditorOpen] = useState(false)
  const ticketOpener = useRef<'line' | 'menu'>('menu')
  const communityRef = useRef<HTMLDivElement>(null)
  const [isHighlighted, setIsHighlighted] = useState(false)
  const [inlineExpanded, setInlineExpanded] = useState(false)
  const { showToast } = useToast()

  // Reset inline expansion when leaving compact mode so cards start collapsed
  // next time. Adjusted during render (not in an effect) per the React docs'
  // "reset state when a prop changes" pattern, since it only needs to run
  // when `compact` itself changes, not after every commit.
  const [prevCompact, setPrevCompact] = useState(compact)
  if (compact !== prevCompact) {
    setPrevCompact(compact)
    if (!compact) setInlineExpanded(false)
  }

  // Check if this show should be highlighted (linked from URL hash)
  useEffect(() => {
    const checkHash = () => {
      if (window.location.hash === `#show-${show.id}`) {
        setIsHighlighted(true)
        // Remove highlight after animation
        setTimeout(() => setIsHighlighted(false), 2000)
      }
    }
    checkHash()
    window.addEventListener('hashchange', checkHash)
    return () => window.removeEventListener('hashchange', checkHash)
  }, [show.id])

  const formatShowAsText = (show: Show): string => {
    const lines = [
      show.title,
      '',
      formatUserTime(show.date_time, show.time_local),
      `${show.venue}, ${show.city}`
    ]

    // Add headliner and support information
    if (show.show_artists && show.show_artists.length > 0) {
      lines.push('')
      
      // Headliners
      const headliners = show.show_artists.filter(artist => artist.position === 'Headliner')
      if (headliners.length > 0) {
        lines.push('Headliner:')
        headliners.forEach(artist => {
          lines.push(`  • ${artist.artist}`)
        })
      }
      
      // Support acts
      const supportActs = show.show_artists.filter(artist => artist.position === 'Support')
      if (supportActs.length > 0) {
        lines.push('Support:')
        supportActs.forEach(artist => {
          lines.push(`  • ${artist.artist}`)
        })
      }
      
      // Local acts
      const localActs = show.show_artists.filter(artist => artist.position === 'Local')
      if (localActs.length > 0) {
        lines.push('Local Support:')
        localActs.forEach(artist => {
          lines.push(`  • ${artist.artist}`)
        })
      }
    }

    if (show.notes) {
      lines.push('')
      lines.push(`Notes: ${show.notes}`)
    }

    if (show.ticket_url) {
      lines.push('')
      lines.push(`Tickets: ${show.ticket_url}`)
    }

    // Add link to the show on the website
    lines.push('')
    lines.push(`Link: ${window.location.origin}/shows#show-${show.id}`)

    return lines.join('\n')
  }

  const handleCopyShowInfo = async () => {
    try {
      const text = formatShowAsText(show)
      await navigator.clipboard.writeText(text)
      showToast({ title: 'Show info copied', type: 'success' })
    } catch (error) {
      console.error('Failed to copy text:', error)
      showToast({
        title: 'Copy Failed',
        description: 'Failed to copy show info',
        type: 'error',
        duration: 3000
      })
    }
  }

  const handleCopyLink = async () => {
    try {
      const url = `${window.location.origin}/shows#show-${show.id}`
      await navigator.clipboard.writeText(url)
      showToast({
        title: 'Link Copied',
        description: 'Show link copied to clipboard',
        type: 'success',
        duration: 3000
      })
    } catch (error) {
      console.error('Failed to copy link:', error)
      showToast({
        title: 'Copy Failed',
        description: 'Failed to copy show link',
        type: 'error',
        duration: 3000
      })
    }
  }

  const handleDuplicate = async () => {
    if (!onDuplicate) return
    
    setLoading(true)
    try {
      const response = await fetch(`/api/shows/${show.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      })

      if (!response.ok) {
        const error = await response.json()
        showToast({
          title: 'Duplicate Failed',
          description: error.error || 'Failed to duplicate show',
          type: 'error',
          duration: 4000
        })
        return
      }

      const duplicatedShow = await response.json()
      onDuplicate(duplicatedShow)
    } catch (error) {
      console.error('Error duplicating show:', error)
      showToast({
        title: 'Duplicate Failed',
        description: 'Failed to duplicate show',
        type: 'error',
        duration: 4000
      })
    } finally {
      setLoading(false)
    }
  }

  const handleRSVP = async (status: 'going' | 'maybe' | 'not_going' | null) => {
    if (loading) return

    setLoading(true)

    try {
      if (status) {
        // Add or update RSVP — identity comes from the session server-side
        const response = await fetch('/api/rsvp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            show_id: show.id,
            status
          })
        })

        if (!response.ok) {
          const error = await response.json()
          showToast({
            title: 'RSVP Failed',
            description: error.error || 'Failed to save RSVP',
            type: 'error',
            duration: 4000
          })
          return
        }
      } else {
        // Remove RSVP completely
        const response = await fetch('/api/rsvp/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            show_id: show.id
          })
        })

        if (!response.ok) {
          const error = await response.json()
          showToast({
            title: 'RSVP Failed',
            description: error.error || 'Failed to remove RSVP',
            type: 'error',
            duration: 4000
          })
          return
        }
      }

      // The RSVP is saved. The ticket question is a separate, optional step that never blocks or undoes it.
      setQuestionOpen(status === 'going' && !isPast && !ticket.questionResolved)

      // Update RSVPs after successful API call
      await onRSVPUpdate?.(status)
    } catch (error) {
      console.error('Error saving RSVP:', error)
      showToast({
        title: 'RSVP Failed',
        description: 'Failed to save RSVP',
        type: 'error',
        duration: 4000
      })
    } finally {
      setLoading(false)
    }
  }

  const userStatus = show.myStatus ?? null
  const ticket = show.myTicket ?? noTicket
  const showQuestion = questionOpen && !ticket.questionResolved && userStatus === 'going' && !isPast

  // Stores the answer. Throws on failure so the question stays open and offers a retry; the RSVP is unaffected.
  const answerTicketQuestion = async (answer: TicketAnswer) => {
    const response = await fetch(`/api/shows/${show.id}/ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer }),
    })
    if (!response.ok) throw new Error('ticket answer failed')
    const data = await response.json() as { ticket: MyTicket }
    await onTicketUpdate?.(data.ticket)
    setQuestionOpen(false)
    // The pressed button is gone; put keyboard focus back on the Going control.
    requestAnimationFrame(() => communityRef.current?.querySelector<HTMLElement>('[data-status="going"]')?.focus())
  }
  const collapsed = compact && !inlineExpanded
  const toggleExpanded = () => setInlineExpanded(expanded => !expanded)
  const dateLabel = formatUserTime(show.date_time, '')
  const time = formatUserTime(show.date_time, show.time_local).slice(dateLabel.length + 2)
  const countdown = isPast ? null : formatDaysUntilShow(show.date_time)
  const artists = show.show_artists ?? []
  const lineupSummary = artists.filter(artist => artist.position !== 'Headliner').map(artist => artist.artist).join(' · ')
  return (
    <article
      id={'show-' + show.id}
      className={cn('show-row', isHighlighted && 'ring-2 ring-primary ring-offset-2 ring-offset-background')}
      data-collapsed={collapsed ? '' : undefined}
      data-compact={compact ? '' : undefined}
      onClick={compact ? event => {
        if (isCompactCardSurfaceClick(event)) toggleExpanded()
      } : undefined}
    >
      <ShowPoster src={show.poster_url} title={show.title} dateLabel={dateLabel} countdown={countdown} />
      <div className="show-info">
        <div className="show-event">
          <header className="show-summary">
            <time className="show-date" dateTime={show.date_time}>
              {dateLabel}
              {countdown && <span className="show-countdown">{countdown}</span>}
            </time>
            <h2 className="show-title">
              {show.title}
              {isPast && <span className="show-past-label">Past</span>}
            </h2>
            <p className="show-venue">
              {show.venue} · {show.city}
              {time && <> <span className="inline-block whitespace-nowrap">· {time}</span></>}
            </p>
            {collapsed && lineupSummary && <p className="show-venue">feat. {lineupSummary}</p>}
          </header>

          {!collapsed && (artists.length > 0 || show.notes) && (
            <div className="show-lineup">
              {artists.length > 0 && <ShowLineup artists={artists} />}
              {show.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{show.notes}</p>}
            </div>
          )}
        </div>

        <div className="show-community" ref={communityRef}>
          <ShowAttendance rsvps={rsvps} isPast={isPast} variant={collapsed ? 'compact' : 'detailed'} />
          <ShowRsvp
            isPast={isPast}
            status={userStatus}
            loading={loading}
            onChange={(status) => void handleRSVP(status)}
            expand={compact ? {
              collapsed: !!collapsed,
              label: (collapsed ? 'Expand ' : 'Collapse ') + show.title,
              onToggle: toggleExpanded,
            } : undefined}
          >
            {!isPast && (
              <div className="show-ticket" aria-live="polite">
                {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
                {!collapsed && !showQuestion && <TicketStatusLine show={show} ticket={ticket} onEdit={() => { ticketOpener.current = 'line'; setTicketEditorOpen(true) }} />}
              </div>
            )}
          </ShowRsvp>
        </div>

        {!collapsed && (
          <ShowActions
            show={show}
            rsvps={rsvps}
            isPast={isPast}
            isAdmin={isAdmin}
            hasLineup={artists.length > 0}
            loading={loading}
            onCopyInfo={handleCopyShowInfo}
            onCopyLink={handleCopyLink}
            onEdit={onEdit}
            onDuplicate={onDuplicate ? handleDuplicate : undefined}
            onAddMerch={onAddMerch}
            onDelete={onDelete}
            onEditTicket={() => { ticketOpener.current = 'menu'; setTicketEditorOpen(true) }}
          />
        )}
      </div>
      {!isPast && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={() => {
            // The opener is the status line or an item of the actions menu (closed, so not focusable): return to the
            // status line while it exists, otherwise to the menu button that opened the item.
            const card = communityRef.current?.closest('article')
            const line = ticketOpener.current === 'line' ? card?.querySelector<HTMLElement>('.show-ticket-status') : null
            return line ?? card?.querySelector<HTMLElement>('button[aria-label^="More options for"]') ?? null
          }}
          onSaved={async (saved) => { await onTicketUpdate?.(saved) }} />
      )}
    </article>
  )
}
