'use client'

// The Hall of Fame on a community profile (FT-0389): up to three favorite concerts, sets and festival editions, each in the order the member
// chose, drawn with the profile's own posters. A category with nothing chosen takes no space; a member with nothing chosen shows no section,
// except to themselves, where it offers the editor and says when some of their choices are hidden from others now.

import { useState } from 'react'
import Link from '@/components/PressLink'
import Image from 'next/image'
import { HallOfFameEditor } from '@/components/member/HallOfFameEditor'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button } from '@/components/ui/button'
import { editionDates, HALL_CATEGORY_LABELS, hallIsEmpty, hallSetName, type HallFestival, type HallOfFame as Hall, type HallSet } from '@/lib/hall-of-fame'
import { seriesPath, showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'
import './hall-of-fame.css'

interface Props {
  hall: Hall
  name: string
  isOwner: boolean
  onSaved: (hall: Hall) => void
}

export function HallOfFame({ hall, name, isOwner, onSaved }: Props) {
  const [editing, setEditing] = useState(false)
  const empty = hallIsEmpty(hall)
  const hidden = isOwner ? hall.hidden ?? 0 : 0
  if (empty && !isOwner) return null
  return (
    <section className="member-section fame" aria-labelledby="member-fame">
      <div className="member-section-head">
        <h2 id="member-fame">Hall of Fame</h2>
        {isOwner && (!empty || hidden > 0) && <Button type="button" variant="link" onClick={() => setEditing(true)} aria-haspopup="dialog">Edit</Button>}
      </div>
      {empty && hidden === 0 ? (
        <div className="fame-invite">
          <p className="member-quiet">Pick up to three favorite concerts, sets and festivals from your own history. Other members see them here.</p>
          <Button type="button" variant="outline" onClick={() => setEditing(true)} aria-haspopup="dialog">Choose favorites</Button>
        </div>
      ) : (
        <div className="fame-groups">
          {hall.concerts.length > 0 && (
            <div className="fame-group">
              <h3>{HALL_CATEGORY_LABELS.concerts.title}</h3>
              <ol className="fame-concerts" aria-label={`${name}’s favorite concerts`}>
                {hall.concerts.map((entry, index) => (
                  <li key={entry.key}>
                    <Link href={showPath(entry.show)} prefetch={false} className="fame-concert">
                      <span className="fame-art">
                        <ProfilePoster show={entry.show} sizes="(min-width: 640px) 180px, 30vw" />
                        <span className="fame-rank" aria-hidden="true">{index + 1}</span>
                      </span>
                      <span className="fame-text">
                        <span className="fame-title">{entry.show.title}</span>
                        <time dateTime={entry.show.date_time}>{formatUserTime(entry.show.date_time, '', entry.show.venue_time_zone)}</time>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {hall.sets.length > 0 && (
            <div className="fame-group">
              <h3>{HALL_CATEGORY_LABELS.sets.title}</h3>
              <ol className="fame-rows" aria-label={`${name}’s favorite sets`}>
                {hall.sets.map((entry, index) => <li key={entry.key}><SetRow entry={entry} rank={index + 1} /></li>)}
              </ol>
            </div>
          )}
          {hall.festivals.length > 0 && (
            <div className="fame-group">
              <h3>{HALL_CATEGORY_LABELS.festivals.title}</h3>
              <ol className="fame-rows" aria-label={`${name}’s favorite festivals`}>
                {hall.festivals.map((entry, index) => <li key={entry.key}><FestivalRow entry={entry} rank={index + 1} /></li>)}
              </ol>
            </div>
          )}
        </div>
      )}
      {hidden > 0 && <p className="member-quiet fame-note">{hidden === 1 ? 'One of your choices is' : `${hidden} of your choices are`} hidden for now. Edit shows why; only you see this.</p>}
      {editing && <HallOfFameEditor onClose={() => setEditing(false)} onSaved={(next) => { onSaved(next); setEditing(false) }} />}
    </section>
  )
}

/** One set: who played it (a b2b set names every artist), its label, and the show it was part of. */
export function SetRow({ entry, rank }: { entry: HallSet; rank?: number }) {
  return (
    <span className="fame-row">
      {rank !== undefined && <span className="fame-row-rank" aria-hidden="true">{rank}</span>}
      <ProfilePoster show={entry.show} sizes="48px" />
      <span className="fame-text">
        <Link href={showPath(entry.show)} prefetch={false} className="fame-title fame-cover">{hallSetName(entry)}</Link>
        <span className="fame-meta">{entry.show.title} · <time dateTime={entry.show.date_time}>{formatUserTime(entry.show.date_time, '', entry.show.venue_time_zone)}</time></span>
      </span>
    </span>
  )
}

/** One festival edition: its group's artwork (or the poster of an attended day), name and dates, and how many days were attended. */
export function FestivalRow({ entry, rank }: { entry: HallFestival; rank?: number }) {
  const { text, year } = editionDates(entry)
  return (
    <span className="fame-row">
      {rank !== undefined && <span className="fame-row-rank" aria-hidden="true">{rank}</span>}
      <FestivalArt entry={entry} />
      <span className="fame-text">
        <Link href={seriesPath(entry.series)} prefetch={false} className="fame-title fame-cover">{entry.series.name} {year}</Link>
        <span className="fame-meta">
          {text}
          {entry.attended !== null && entry.days > 1 && ` · ${entry.attended === entry.days ? 'Every day' : `${entry.attended} of ${entry.days} days`}`}
        </span>
      </span>
    </span>
  )
}

function FestivalArt({ entry }: { entry: HallFestival }) {
  const [failed, setFailed] = useState(false)
  if (entry.series.artwork_url && !failed) {
    return (
      <span className="member-poster fame-square" aria-hidden="true">
        <Image src={entry.series.artwork_url} alt="" fill sizes="48px" className="object-cover" onError={() => setFailed(true)} />
      </span>
    )
  }
  return <ProfilePoster show={{ id: entry.pick.show, title: entry.series.name, venue: '', city: '', poster_url: entry.poster_url }} sizes="48px" />
}
