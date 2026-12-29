import Image from 'next/image'
import { Music } from 'lucide-react'
import Link from '@/components/PressLink'
import { Badge, badgeVariants } from '@/components/ui/badge'
import type { ShowCardArtist, ShowMemberRef } from '@/lib/costs'
import { artistPath, memberPath } from '@/lib/entities'
import { cn } from '@/lib/utils'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * One billed artist on an expanded card (UX-B). An artist with an identity opens its profile through the same route the
 * lineup uses; an entry with none stays the plain chip it was. The chip keeps its colours and artwork either way, and sits
 * inside the expanded panel, outside the row's click layer, so it never expands, collapses or edits anything.
 */
export function ArtistChip({ artist, headliner, tag = null }: { artist: ShowCardArtist; headliner: boolean; tag?: string | null }) {
  const tone = headliner ? 'bg-primary/10 border border-primary/20' : 'bg-muted/50 border border-border'
  const chip = cn('flex items-center gap-1.5 px-2 py-1 rounded-chip', tone)
  const content = (
    <>
      {artist.image_url ? (
        <Image src={artist.image_url} alt="" width={20} height={20} className="w-5 h-5 rounded-full object-cover" />
      ) : (
        <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center">
          <Music aria-hidden="true" className="w-2.5 h-2.5 text-muted-foreground" />
        </div>
      )}
      <span className={headliner ? 'text-sm font-medium' : 'text-sm text-muted-foreground'}>{artist.artist}</span>
      {/* A set label keeps a second set by the same artist apart from the first (FT-0068). */}
      {tag && <span className="text-xs text-muted-foreground">{tag}</span>}
    </>
  )
  return typeof artist.artist_id === 'string' && UUID.test(artist.artist_id)
    ? (
      <Link href={artistPath({ id: artist.artist_id, slug: artist.artist_slug })} className={cn(chip, 'transition-colors', headliner ? 'hover:bg-primary/20' : 'hover:bg-accent')} prefetch={false}>
        {content}
      </Link>
    )
    : <div className={chip}>{content}</div>
}

/** A Going name. A member account opens its community profile, the viewer's own included; an unclaimed historical name has none. */
export function AttendeeChip({ member }: { member: ShowMemberRef }) {
  const chip = cn(badgeVariants({ variant: 'success' }), 'rounded-full px-2 font-medium')
  return member.userId
    ? (
      <Link href={memberPath({ userId: member.userId, username: member.username })} className={cn(chip, 'min-h-6 transition-colors hover:bg-success/25')} prefetch={false}>
        {member.displayName}
      </Link>
    )
    : <Badge variant="success" className="rounded-full px-2 font-medium">{member.displayName}</Badge>
}
