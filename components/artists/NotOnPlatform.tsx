'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { ArtistIdentity } from '@/lib/entities'

// FT-0383: the mark "this artist has no profile there" (Spotify since MIG-141), inside the dialog that links one. Administrators only, like the dialog; the
// route and the database check again. A marked artist leaves that service's list of missing links and its bulk matching. It can be
// taken back here, and linking a profile removes it.

const NAMES = { spotify: 'Spotify', apple: 'Apple Music', soundcloud: 'SoundCloud' }

export function NotOnPlatform({ artist, platform, disabled, onDone }: {
  artist: ArtistIdentity
  platform: keyof typeof NAMES
  disabled?: boolean
  onDone: (artist: ArtistIdentity, message: string) => void
}) {
  const marked = Boolean(platform === 'spotify' ? artist.spotify_absent : platform === 'apple' ? artist.apple_music_absent : artist.soundcloud_absent)
  const name = NAMES[platform]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/artists/${artist.id}/not-on`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform, absent: !marked }),
      })
      const data = await response.json().catch(() => ({})) as { artist?: ArtistIdentity; error?: string }
      if (!response.ok || !data.artist) { setError(data.error || 'Could not save that. Try again.'); return }
      onDone(data.artist, marked
        ? `The mark is removed. The artist counts as missing a ${name} link again.`
        : `Marked as not on ${name}. It is no longer listed as missing that link.`)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="apple-picker">
      {marked && <p className="apple-picker-note">Marked as not on {name}, so it is not listed as missing a link.</p>}
      <div className="apple-actions">
        <Button type="button" variant="link" className="px-0 underline" onClick={() => void save()} loading={busy} disabled={disabled}>
          {marked ? 'Take the mark back' : `Not on ${name}`}
        </Button>
      </div>
      {error && <p className="apple-picker-status" role="alert">{error}</p>}
    </div>
  )
}
