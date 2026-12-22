import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { artworkKeyOf, type Award } from '@/lib/achievements/present'
import type { MedalSize } from '@/lib/achievements/medal-assets'

/** The medal of one earned award, built in or secret. */
export function AwardMedal({ award, size, loading }: { award: Award; size: MedalSize; loading?: 'lazy' | 'eager' }) {
  return award.secret
    ? <AchievementMedal secret="earned" secretArtwork={award.secret} size={size} loading={loading} />
    : <AchievementMedal artKey={artworkKeyOf(award)} size={size} loading={loading} />
}
