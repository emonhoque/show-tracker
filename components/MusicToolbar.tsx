'use client'

import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'

interface MusicToolbarProps {
  /** The "Manage Artists" trigger (ArtistsListModal on the Music page). */
  manageArtists: ReactNode
  refreshing: boolean
  refreshDisabled: boolean
  onRefresh: () => void
  search: string
  onSearchChange: (value: string) => void
  rangeLabel: string
}

/**
 * The Music toolbar: artist management, refresh, the shared SearchField and
 * the range label, laid out by `.music-toolbar` (app/music/music.css). The
 * artist modal is a slot so the dev-only UI Kit can render this exact toolbar
 * with an inert trigger instead of one that calls the API.
 */
export function MusicToolbar({
  manageArtists,
  refreshing,
  refreshDisabled,
  onRefresh,
  search,
  onSearchChange,
  rangeLabel,
}: MusicToolbarProps) {
  return (
    <div className="music-toolbar">
      {manageArtists}
      <ActionButton
        type="button"
        iconOnly
        className="music-icon-action"
        aria-label="Refresh releases"
        title="Refresh releases"
        disabled={refreshDisabled}
        onClick={onRefresh}
      >
        <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : undefined} />
      </ActionButton>
      <SearchField
        value={search}
        onValueChange={onSearchChange}
        label="Search releases and artists"
        wrapperClassName="music-search"
      />
      <span className="music-range">{rangeLabel}</span>
    </div>
  )
}
