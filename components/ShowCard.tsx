'use client'

import { useState, useEffect } from 'react'
import { Show, RSVPSummary } from '@/lib/types'
import { formatUserTime, formatDaysUntilShow } from '@/lib/time'
import { formatNameForDisplay } from '@/lib/validation'
import { ShowPoster } from '@/components/ShowPoster'
import { cn } from '@/lib/utils'
import { ShowLineup } from '@/components/ShowLineup'
import { useToast } from '@/components/ui/toast'
import { rsvpStatusOptions as statusOptions, ShowRsvp } from '@/components/ShowRsvp'
import { ShowActions } from '@/components/ShowActions'

interface ShowCardProps {
  show: Show
  isPast: boolean
  rsvps: RSVPSummary
  isAdmin?: boolean
  onEdit?: (show: Show) => void
  onDelete?: (showId: string) => void
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void
  onDuplicate?: (show: Show) => void
  onAddMerch?: (show: Show) => void
  compact?: boolean
}

export function ShowCard({ show, isPast, rsvps, isAdmin = false, onEdit, onDelete, onRSVPUpdate, onDuplicate, onAddMerch, compact }: ShowCardProps) {
  const [loading, setLoading] = useState(false)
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

      // Update RSVPs after successful API call
      if (onRSVPUpdate) {
        onRSVPUpdate(status)
      }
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
  const collapsed = compact && !inlineExpanded
  const dateLabel = formatUserTime(show.date_time, '')
  const time = formatUserTime(show.date_time, show.time_local).slice(dateLabel.length + 2)
  const countdown = isPast ? null : formatDaysUntilShow(show.date_time)
  const artists = show.show_artists ?? []
  const lineupSummary = artists.filter(artist => artist.position !== 'Headliner').map(artist => artist.artist).join(' · ')
  const attendance = statusOptions.map(({ value, label, color }) => ({
    value,
    label: isPast && value === 'going' ? 'Went' : label,
    color,
    names: rsvps[value],
  })).filter(({ names }) => names.length > 0)

  return (
    <article
      id={'show-' + show.id}
      className={cn('show-row', isHighlighted && 'ring-2 ring-primary ring-offset-2 ring-offset-background')}
      data-collapsed={collapsed ? '' : undefined}
      data-compact={compact ? '' : undefined}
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

        <div className="show-community">
          <div className="show-attendance" aria-label={isPast ? 'Attendance' : 'Community RSVPs'}>
            {attendance.length === 0 ? (
              <p className="text-text-subtle">{isPast ? 'No attendance recorded' : 'No responses yet'}</p>
            ) : (
              <>
                {collapsed && (
                  <>
                    <p className="show-attendance-summary">{attendance.map(({ names, label }) => names.length + ' ' + label.toLowerCase()).join(' · ')}</p>
                    <div className="show-attendee-preview" aria-hidden="true">
                      {attendance.flatMap(({ color, names }) => names.map(name => ({ color, name }))).slice(0, 5)
                        .map(({ color, name }, index) => (
                          <span key={name + index} title={formatNameForDisplay(name)} className={color}>
                            {formatNameForDisplay(name).charAt(0).toUpperCase()}
                          </span>
                        ))}
                    </div>
                  </>
                )}
                {attendance.map(({ value, label, color, names }) => (
                  <p key={value} className="show-attendance-group">
                    <span className={cn('show-attendance-label', color)}>{label} ({names.length})</span>
                    <span>{names.map(formatNameForDisplay).join(', ')}</span>
                  </p>
                ))}
              </>
            )}
          </div>

          <ShowRsvp
            isPast={isPast}
            status={userStatus}
            loading={loading}
            onChange={(status) => void handleRSVP(status)}
            expand={compact ? {
              collapsed: !!collapsed,
              label: (collapsed ? 'Expand ' : 'Collapse ') + show.title,
              onToggle: () => setInlineExpanded(!inlineExpanded),
            } : undefined}
          />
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
          />
        )}
      </div>
    </article>
  )
}
