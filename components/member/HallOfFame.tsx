'use client'

// Top Picks on a community profile (FT-0389): up to three favorite concerts, sets, festivals, artists, songs and albums, in the order the member chose.
// One bar, closed until it is pressed, with a small picture of the choices; opened, each category with its first choice the largest. A category with
// nothing chosen takes no space, and a member with nothing chosen shows no section, except to themselves, where the bar opens the editor. On a wide
// screen the opened bar offers its owner the categories that are still empty, beside Edit; on a phone Edit alone reaches all six. The opened part
// is drawn when it is first opened, so its pictures are not loaded for someone who only passes by.

import { useId, useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ChevronDown, Plus } from 'lucide-react'
import { HallOfFameEditor } from '@/components/member/HallOfFameEditor'
import { PickArt, shapeOf } from '@/components/member/PickArt'
import { Both } from '@/components/member/PosterWall'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Button } from '@/components/ui/button'
import {
  editionDates, HALL_CATEGORIES, HALL_CATEGORY_LABELS, hallIsEmpty, hallTitle, LIVE_CATEGORIES, MUSIC_CATEGORIES,
  type HallCategory, type HallEntry, type HallOfFame as Hall,
} from '@/lib/hall-of-fame'
import type { MemberProfileData } from '@/lib/member-profile-read'
import { seriesPath, showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'
import './hall-of-fame.css'

interface Props {
  hall: Hall
  member: MemberProfileData['profile']
  viewer: MemberProfileData['viewer']
  isOwner: boolean
  onSaved: (hall: Hall) => void
}

/** With this few choices a phone has room for all of them in the closed bar; with more it shows the first of each category. */
const FEW = 5

export function HallOfFame({ hall, member, viewer, isOwner, onSaved }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const [editing, setEditing] = useState<HallCategory | null>(null)
  const hidden = isOwner ? hall.hidden ?? 0 : 0
  const nothing = hallIsEmpty(hall) && hidden === 0
  if (hallIsEmpty(hall) && !isOwner) return null
  const chosen = HALL_CATEGORIES.filter((category) => hall[category].length > 0)
  const missing = isOwner ? HALL_CATEGORIES.filter((category) => hall[category].length === 0) : []
  const edit = (category: HallCategory) => setEditing(category)
  const band = (categories: readonly HallCategory[]) => {
    const shown = categories.filter((category) => hall[category].length > 0)
    return shown.length > 0 && (
      <div className="tp-band">
        {shown.map((category) => (
          <div key={category} className="tp-group" data-round={shapeOf(category)}>
            <h3>{HALL_CATEGORY_LABELS[category].title}</h3>
            <ol aria-label={`${member.displayName}’s favorite ${category}`}>
              {hall[category].map((entry, index) => <Pick key={entry.key} entry={entry} rank={index + 1} category={category} both={viewer && 'together' in entry && entry.together ? <Both member={member} viewer={viewer} size={24} /> : null} />)}
            </ol>
          </div>
        ))}
      </div>
    )
  }
  return (
    <section className="member-section tp" aria-labelledby={`${id}-name`}>
      {nothing ? (
        <div className="tp-bar tp-start">
          <h2 id={`${id}-name`}><button type="button" className="tp-toggle" aria-haspopup="dialog" onClick={() => edit('concerts')}>Choose your Top Picks</button></h2>
          <span className="tp-preview tp-ghosts" aria-hidden="true">{HALL_CATEGORIES.map((category) => <span key={category} className="tp-pile" data-round={shapeOf(category)}><i /></span>)}</span>
          <span className="tp-chev" aria-hidden="true"><Plus /></span>
        </div>
      ) : (
        <>
          <div className="tp-bar" data-open={open ? '' : undefined}>
            <h2 id={`${id}-name`}>
              <button type="button" className="tp-toggle" aria-expanded={open} aria-controls={`${id}-picks`} onClick={() => { setOpened(true); setOpen(!open) }}>Top Picks</button>
            </h2>
            <span className="tp-preview" aria-hidden="true" data-few={chosen.reduce((sum, category) => sum + hall[category].length, 0) <= FEW ? '' : undefined}>
              {chosen.map((category) => (
                <span key={category} className="tp-pile" data-round={shapeOf(category)}>
                  {hall[category].map((entry) => <span key={entry.key}><PickArt entry={entry} small sizes="40px" /></span>)}
                </span>
              ))}
            </span>
            {isOwner && <span className="tp-actions">
              {missing.map((category) => (
                <Button key={category} type="button" variant="ghost" className="tp-add" aria-haspopup="dialog" aria-label={`Add ${category}`} onClick={() => edit(category)}><Plus aria-hidden="true" />{HALL_CATEGORY_LABELS[category].title}</Button>
              ))}
              <Button type="button" variant="link" aria-haspopup="dialog" onClick={() => edit(chosen[0] ?? 'concerts')}>Edit</Button>
            </span>}
            <span className="tp-chev" aria-hidden="true"><ChevronDown /></span>
          </div>
          <div className="tp-body" id={`${id}-picks`} data-open={open ? '' : undefined} inert={!open}>
            <div>
              {opened && (
                <div className="tp-inner">
                  {band(LIVE_CATEGORIES)}
                  {band(MUSIC_CATEGORIES)}
                  {hidden > 0 && <p className="member-quiet">{hidden === 1 ? 'One of your choices is' : `${hidden} of your choices are`} hidden for now. Edit shows why; only you see this.</p>}
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {editing && <HallOfFameEditor start={editing} onClose={() => setEditing(null)} onSaved={(next) => { onSaved(next); setEditing(null) }} />}
    </section>
  )
}

/** The line under a favorite's name: when it was, whose show it was, or who made it. */
export function pickLine(entry: HallEntry): string | null {
  if (entry.kind === 'concert') return formatUserTime(entry.show.date_time, '', entry.show.venue_time_zone)
  if (entry.kind === 'set') return entry.show.title
  return entry.kind === 'festival' ? editionDates(entry).text : entry.by
}

function Pick({ entry, rank, category, both }: { entry: HallEntry; rank: number; category: HallCategory; both: ReactNode }) {
  const name = hallTitle(entry)
  const line = pickLine(entry)
  const href = entry.kind === 'festival' ? seriesPath(entry.series) : 'show' in entry ? showPath(entry.show) : entry.href
  const onSpotify = Boolean(href?.startsWith('https://open.spotify.com/'))
  const inside = (
    <>
      <span className="tp-art" data-round={shapeOf(category)}>
        <span><PickArt entry={entry} sizes={rank === 1 ? '(min-width: 1000px) 160px, 130px' : '(min-width: 1000px) 100px, 86px'} />{both}</span>
      </span>
      <span className="tp-text">
        <span className="member-title"><span className="tp-rank">{rank}</span> {name}</span>
        {(line || onSpotify) && <span>{onSpotify && <SpotifyIcon />}{line ?? 'Spotify'}</span>}
        {both && <span className="sr-only">You were there too</span>}
        {onSpotify && <span className="sr-only">Opens Spotify in a new tab</span>}
      </span>
    </>
  )
  return <li>{!href ? inside : onSpotify ? <a href={href} target="_blank" rel="noopener noreferrer" title={name}>{inside}</a> : <Link href={href} prefetch={false} title={name}>{inside}</Link>}</li>
}
