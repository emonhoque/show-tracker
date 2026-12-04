import Image from 'next/image'
import { Music } from 'lucide-react'
import type { ShowArtist } from '@/lib/types'

const roles = [
  ['Headliner', 'Headliner'],
  ['Support', 'Support'],
  ['Local', 'Local Support'],
] as const

const artistClass = 'inline-flex min-w-0 items-center gap-1.5 rounded-chip bg-muted px-2 py-1 text-sm font-medium'

export function ShowLineup({ artists }: { artists: ShowArtist[] }) {
  return (
    <dl className="space-y-2">
      {roles.map(([position, label]) => {
        const group = artists
          .filter((artist) => artist.position === position)
          .sort((a, b) => Number(Boolean(b.spotify_id)) - Number(Boolean(a.spotify_id)))
        if (!group.length) return null

        return (
          <div key={position} className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
            <dt className="pt-1 text-[0.6875rem] font-label leading-body tracking-label text-muted-foreground uppercase">{label}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {group.map((artist, index) => {
                const content = (
                  <>
                    {artist.image_url ? (
                      <Image src={artist.image_url} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full object-cover" />
                    ) : (
                      <Music aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{artist.artist}</span>
                  </>
                )
                const key = `${artist.spotify_id || artist.artist}-${index}`
                return artist.spotify_url ? (
                  <a key={key} href={artist.spotify_url} target="_blank" rel="noopener noreferrer" className={`${artistClass} hover:bg-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring`}>
                    {content}
                  </a>
                ) : (
                  <span key={key} className={artistClass}>{content}</span>
                )
              })}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
