'use client'

import { useState, useEffect } from 'react'
import { ActionButton } from '@/components/ui/button'
import { Show, RSVPSummary } from '@/lib/types'
import { formatUserTime, formatDaysUntilShow } from '@/lib/time'
import { formatNameForDisplay } from '@/lib/validation'
import { ChevronDown, ChevronUp, Copy, Edit, Ellipsis, ExternalLink, Link2, ShoppingBag, Trash2 } from 'lucide-react'
import { ShowPoster } from '@/components/ShowPoster'
import { cn } from '@/lib/utils'
import { ShowLineup } from '@/components/ShowLineup'
import { ExportToCalendar } from '@/components/ExportToCalendar'
import { ShareShowImage } from '@/components/ShareShowImage'
import { useToast } from '@/components/ui/toast'

// Apple Music icon as SVG component

const AppleMusicIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 256 256" fill="currentColor">
    <g transform="translate(1.4065934065934016 1.4065934065934016) scale(2.81 2.81)">
      <circle cx="45" cy="45" r="45" fill="currentColor"/>
      <path d="M 63.574 17.51 c -0.195 0.018 -1.931 0.326 -2.14 0.368 l -24.029 4.848 l -0.009 0.002 c -0.627 0.132 -1.118 0.355 -1.498 0.674 c -0.458 0.384 -0.712 0.927 -0.808 1.561 c -0.02 0.135 -0.054 0.409 -0.054 0.813 c 0 0 0 24.55 0 30.074 c 0 0.703 -0.056 1.386 -0.532 1.967 c -0.476 0.582 -1.064 0.757 -1.754 0.896 c -0.523 0.106 -1.046 0.211 -1.57 0.317 c -1.985 0.4 -3.276 0.671 -4.446 1.125 c -1.118 0.433 -1.956 0.986 -2.623 1.686 c -1.323 1.386 -1.859 3.265 -1.675 5.026 c 0.157 1.502 0.833 2.94 1.994 4.002 c 0.784 0.719 1.763 1.264 2.917 1.496 c 1.197 0.24 2.472 0.157 4.336 -0.22 c 0.993 -0.2 1.922 -0.512 2.807 -1.035 c 0.876 -0.516 1.626 -1.206 2.212 -2.046 c 0.588 -0.842 0.968 -1.779 1.177 -2.773 c 0.216 -1.026 0.267 -1.954 0.267 -2.978 V 37.229 c 0 -1.397 0.395 -1.765 1.523 -2.039 c 0 0 19.973 -4.029 20.905 -4.211 c 1.3 -0.249 1.913 0.121 1.913 1.484 V 50.27 c 0 0.705 -0.007 1.419 -0.487 2.003 c -0.476 0.582 -1.064 0.757 -1.754 0.896 c -0.523 0.106 -1.046 0.211 -1.57 0.317 c -1.985 0.4 -3.276 0.671 -4.446 1.125 c -1.118 0.433 -1.956 0.986 -2.623 1.686 c -1.323 1.386 -1.907 3.265 -1.722 5.026 c 0.157 1.502 0.88 2.94 2.041 4.002 c 0.784 0.719 1.763 1.249 2.917 1.482 c 1.197 0.24 2.472 0.155 4.336 -0.22 c 0.993 -0.2 1.922 -0.499 2.807 -1.022 c 0.876 -0.517 1.626 -1.206 2.212 -2.046 c 0.588 -0.842 0.968 -1.779 1.177 -2.773 c 0.216 -1.026 0.225 -1.954 0.225 -2.978 V 19.634 C 65.604 18.251 64.874 17.398 63.574 17.51 z" fill="white"/>
    </g>
  </svg>
)
import * as DropdownMenu from '@/components/ui/dropdown-menu'

const statusOptions = [
  { value: 'going', label: 'Going', color: 'text-rsvp-going' },
  { value: 'maybe', label: 'Maybe', color: 'text-rsvp-maybe' },
  { value: 'not_going', label: 'Not Going', color: 'text-rsvp-not-going' },
] as const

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

          <div className="show-rsvp">
            <div className="show-rsvp-main">
              {isPast ? (
                <ActionButton type="button" className="show-rsvp-button" data-status="going"
                  aria-pressed={userStatus === 'going'} disabled={loading}
                  onClick={() => void handleRSVP(userStatus === 'going' ? null : 'going')}>
                  {userStatus === 'going' ? 'Was there' : 'I was there!'}
                </ActionButton>
              ) : (
                <div role="group" aria-label="Your RSVP" className="show-rsvp-options">
                  {statusOptions.map(({ value, label }) => (
                    <ActionButton type="button" key={value} data-status={value} className="show-rsvp-button"
                      aria-pressed={userStatus === value} disabled={loading}
                      onClick={() => void handleRSVP(userStatus === value ? null : value)}>
                      {label}
                    </ActionButton>
                  ))}
                </div>
              )}
              {compact && (
                <ActionButton type="button" iconOnly className="show-expand" aria-expanded={!collapsed}
                  aria-label={(collapsed ? 'Expand ' : 'Collapse ') + show.title}
                  onClick={() => setInlineExpanded(!inlineExpanded)}>
                  {collapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
                </ActionButton>
              )}
            </div>
            {userStatus && (
              <ActionButton type="button" variant="link" className="show-clear" disabled={loading} onClick={() => void handleRSVP(null)}>
                {isPast ? 'Clear attendance' : 'Clear RSVP'}
              </ActionButton>
            )}
          </div>
        </div>

        {!collapsed && (
          <div className="show-actions">
            {show.ticket_url && !isPast && (
              <ActionButton asChild>
                <a href={show.ticket_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Tickets</a>
              </ActionButton>
            )}
            {!isPast && <ExportToCalendar show={show} />}
            <ShareShowImage show={show} rsvps={rsvps} isPast={isPast} />
            {show.google_photos_url && isPast && (
              <ActionButton asChild>
                <a href={show.google_photos_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Photos</a>
              </ActionButton>
            )}
            {!artists.length && show.apple_music_url && (
              <ActionButton asChild>
                <a href={show.apple_music_url} target="_blank" rel="noopener noreferrer"><AppleMusicIcon className="size-4" />Apple Music</a>
              </ActionButton>
            )}
            <DropdownMenu.DropdownMenu>
              <DropdownMenu.DropdownMenuTrigger asChild>
                <ActionButton type="button" iconOnly aria-label={'More options for ' + show.title}>
                  <Ellipsis aria-hidden="true" />
                </ActionButton>
              </DropdownMenu.DropdownMenuTrigger>
              <DropdownMenu.DropdownMenuContent align="start">
                <DropdownMenu.DropdownMenuItem onSelect={handleCopyShowInfo}><Copy />Copy info</DropdownMenu.DropdownMenuItem>
                <DropdownMenu.DropdownMenuItem onSelect={handleCopyLink}><Link2 />Copy link</DropdownMenu.DropdownMenuItem>
                {onEdit && <DropdownMenu.DropdownMenuItem onSelect={() => onEdit(show)}><Edit />Edit</DropdownMenu.DropdownMenuItem>}
                {onDuplicate && !isPast && (
                  <DropdownMenu.DropdownMenuItem onSelect={handleDuplicate} disabled={loading}><Copy />Duplicate</DropdownMenu.DropdownMenuItem>
                )}
                {isPast && onAddMerch && (
                  <DropdownMenu.DropdownMenuItem onSelect={() => onAddMerch(show)}><ShoppingBag />Add merch</DropdownMenu.DropdownMenuItem>
                )}
                {isAdmin && onDelete && (
                  <DropdownMenu.DropdownMenuItem variant="destructive" onSelect={() => onDelete(show.id)}><Trash2 />Delete</DropdownMenu.DropdownMenuItem>
                )}
              </DropdownMenu.DropdownMenuContent>
            </DropdownMenu.DropdownMenu>
          </div>
        )}
      </div>
    </article>
  )
}
