'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Search, Ticket } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Label } from '@/components/ui/form'
import { IdentityList, IdentityRow, IdentityThumb, SelectedIdentity } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { dayText } from '@/lib/day-text'
import { showDay } from '@/lib/show-calendar'
import type { Show, ShowArtist, SpotifyArtist } from '@/lib/types'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'

export type MerchShowOption = Pick<Show, 'id' | 'title' | 'date_time' | 'venue' | 'show_artists' | 'venue_time_zone'>

const showDate = dayText({ month: 'short', day: 'numeric', year: 'numeric' })
const formatShowDate = (show: Pick<Show, 'date_time' | 'venue_time_zone'>) => (Number.isNaN(Date.parse(show.date_time)) ? '' : showDate(showDay(show.date_time, show.venue_time_zone)))

export function MerchArtistPicker({
  inputRef,
  artistName,
  artistImage,
  disabled,
  onSelectArtist,
  onClear,
  onLinkingChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  artistName: string
  artistImage: string | null
  disabled?: boolean
  onSelectArtist: (name: string, artistId: string | null, imageUrl: string | null) => void
  onClear: () => void
  onLinkingChange: (linking: boolean) => void
}) {
  const { submit: postWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()
  const inputId = useId()
  const selectedActionRef = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SpotifyArtist[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [linkingId, setLinkingId] = useState<string | null>(null)

  const handleSearch = async () => {
    const q = query.trim()
    if (!q || searching || linkingId || disabled) return
    setSearching(true)
    setSearchError('')
    try {
      const res = await fetch(`/api/artists/search?q=${encodeURIComponent(q)}`)
      if (res.ok) {
        const data = await res.json()
        setResults(data.artists || [])
        setSearched(true)
      } else {
        const data = await res.json().catch(() => ({}))
        setSearchError(data.error || 'Could not search Spotify. Try again.')
      }
    } catch {
      setSearchError('Could not search Spotify. Try again.')
    } finally {
      setSearching(false)
    }
  }

  const handleSelect = async (artist: SpotifyArtist) => {
    if (disabled || linkingId) return
    setLinkingId(artist.id)
    onLinkingChange(true)
    const imageUrl = artist.images?.[0]?.url || null
    let dbId: string | null = null
    try {
      const res = await postWithChoice('/api/artists', { spotifyId: artist.id })
      if (!res) {
        // The person cancelled the "this artist may already be here" choice: nothing is selected.
        setLinkingId(null)
        onLinkingChange(false)
        return
      }
      if (res.ok) {
        const dbArtist = await res.json()
        dbId = dbArtist.id ?? null
      }
    } catch {
      // Still keep the name even if DB upsert fails
    } finally {
      setLinkingId(null)
      onLinkingChange(false)
    }
    setQuery('')
    setResults([])
    setSearched(false)
    setSearchError('')
    onSelectArtist(artist.name, dbId, imageUrl)
    requestAnimationFrame(() => selectedActionRef.current?.focus())
  }

  if (artistName) {
    return (
      <SelectedIdentity
        label="Artist"
        required
        thumb={<IdentityThumb src={artistImage} kind="artist" />}
        title={artistName}
        action="Change"
        actionLabel="Change artist"
        actionRef={selectedActionRef}
        disabled={disabled}
        onAction={() => {
          setQuery('')
          setResults([])
          setSearched(false)
          setSearchError('')
          onClear()
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      />
    )
  }

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={inputId}>
        Artist
        <span aria-hidden="true" className="ms-0.5 text-danger">*</span>
      </Label>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          type="search"
          value={query}
          aria-required="true"
          disabled={disabled || linkingId !== null}
          onChange={(e) => {
            setQuery(e.target.value)
            setSearchError('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void handleSearch()
            }
          }}
          placeholder="Search Spotify for an artist…"
        />
        <ActionButton
          type="button"
          onClick={() => void handleSearch()}
          disabled={disabled || searching || linkingId !== null || !query.trim()}
          loading={searching}
          iconOnly
          aria-label="Search for artist"
        >
          <Search aria-hidden="true" />
        </ActionButton>
      </div>
      {searchError && (
        <p role="alert" className="text-xs font-medium text-danger">
          {searchError}
        </p>
      )}
      {results.length > 0 && (
        <div className="max-h-56 overflow-y-auto rounded-control border border-border bg-card px-3">
          <IdentityList>
            {results.map((artist) => {
              const meta = [
                artist.followers?.total != null ? `${artist.followers.total.toLocaleString()} followers` : null,
                artist.genres?.length ? artist.genres.slice(0, 3).join(', ') : null,
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <IdentityRow
                  key={artist.id}
                  thumb={<IdentityThumb src={artist.images?.[0]?.url} kind="artist" />}
                  title={artist.name}
                  meta={meta || undefined}
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || linkingId !== null}
                      loading={linkingId === artist.id}
                      aria-label={`Select ${artist.name}`}
                      onClick={() => void handleSelect(artist)}
                    >
                      Select
                    </Button>
                  }
                />
              )
            })}
          </IdentityList>
        </div>
      )}
      {searched && results.length === 0 && !searching && !searchError && (
        <p role="status" className="text-xs text-muted-foreground">
          No artists found. Try another search.
        </p>
      )}
      {choiceDialog}
    </div>
  )
}

export function MerchShowPicker({
  inputRef,
  shows,
  selectedShowId,
  fallbackTitle,
  dropdownOpen,
  onDropdownOpenChange,
  disabled,
  onSelectShow,
  onClear,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  shows: MerchShowOption[]
  selectedShowId: string
  fallbackTitle?: string
  dropdownOpen: boolean
  onDropdownOpenChange: (open: boolean) => void
  disabled?: boolean
  onSelectShow: (show: MerchShowOption) => void
  onClear: () => void
}) {
  const inputId = useId()
  const listId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const selectedActionRef = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onDropdownOpenChange(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [onDropdownOpenChange])

  const filteredShows = shows.filter((s) => {
    if (!query) return true
    const q = query.toLowerCase()
    const artistNames = ((s.show_artists as ShowArtist[] | undefined) || [])
      .map((a) => a.artist.toLowerCase())
      .join(' ')
    return s.title.toLowerCase().includes(q) || s.venue.toLowerCase().includes(q) || artistNames.includes(q)
  })

  if (selectedShowId) {
    const selected = shows.find((s) => s.id === selectedShowId)
    const title = selected?.title || fallbackTitle || 'Selected show'
    const dateText = selected?.date_time ? formatShowDate(selected) : ''
    const meta = [selected?.venue, dateText].filter(Boolean).join(' · ')
    return (
      <SelectedIdentity
        label="Purchased at show"
        thumb={<IdentityThumb kind="show" size={32} />}
        title={title}
        meta={meta || undefined}
        action="Clear"
        actionLabel="Clear purchased at show"
        actionRef={selectedActionRef}
        disabled={disabled}
        onAction={() => {
          setQuery('')
          onClear()
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      />
    )
  }

  const focusOptionAt = (index: number) => {
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-show-option]')
    if (!buttons || buttons.length === 0) return
    if (index < 0) {
      inputRef.current?.focus()
      return
    }
    if (index >= buttons.length) return
    buttons[index].focus()
  }

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!dropdownOpen) onDropdownOpenChange(true)
      requestAnimationFrame(() => focusOptionAt(0))
    } else if (e.key === 'Escape' && dropdownOpen) {
      e.preventDefault()
      e.stopPropagation()
      onDropdownOpenChange(false)
    }
  }

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={inputId}>Purchased at show</Label>
      <div className="relative" ref={containerRef}>
        <Input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={dropdownOpen}
          aria-controls={dropdownOpen ? listId : undefined}
          aria-autocomplete="list"
          value={query}
          disabled={disabled}
          onChange={(e) => {
            setQuery(e.target.value)
            onDropdownOpenChange(true)
          }}
          onFocus={() => onDropdownOpenChange(true)}
          onKeyDown={handleInputKeyDown}
          placeholder="Search past shows…"
        />
        {dropdownOpen && (
          <div className="absolute z-50 mt-1 w-full rounded-control border border-border bg-popover shadow-lg">
            <ul
                ref={listRef}
                id={listId}
                role="listbox"
                aria-label="Past shows"
                className="focus-inset-stack max-h-48 divide-y divide-border overflow-y-auto"
              >
                {filteredShows.map((s, index) => {
                  const artists = ((s.show_artists as ShowArtist[] | undefined) || [])
                    .map((a) => a.artist)
                    .join(', ')
                  const dateText = s.date_time ? formatShowDate(s) : ''
                  return (
                    <li key={s.id} role="presentation">
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        data-show-option=""
                        className="flex min-h-[var(--control-height)] w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                        onClick={() => {
                          setQuery('')
                          onDropdownOpenChange(false)
                          onSelectShow(s)
                          requestAnimationFrame(() => selectedActionRef.current?.focus())
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault()
                            focusOptionAt(index + 1)
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault()
                            focusOptionAt(index - 1)
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            inputRef.current?.focus()
                            onDropdownOpenChange(false)
                          }
                        }}
                      >
                        <Ticket aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {s.title} · {s.venue}
                          {dateText ? ` (${dateText})` : ''}
                          {artists ? ` · ${artists}` : ''}
                        </span>
                      </button>
                    </li>
                  )
                })}
            </ul>
            {filteredShows.length === 0 && (
              <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                No matching shows
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
