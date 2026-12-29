import type { FeatureId } from '@/lib/features'
import type { ProfileSummaries } from '@/lib/profile-overview'

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * What a member who hides a feature should know: that its records are kept, with their number where it is known, and what stops or goes on
 * meanwhile. Settings says it on the feature's row and a hidden page opened by an old link says it too.
 */
export function keptWhileHidden(id: FeatureId, summaries: ProfileSummaries | null = null): string {
  switch (id) {
    case 'spending': {
      const { shows = 0, festivals = 0 } = summaries?.spending ?? {}
      const parts = [...(shows ? [count(shows, 'show')] : []), ...(festivals ? [count(festivals, 'festival')] : [])]
      return parts.length ? `Your expenses for ${parts.join(' and ')} are kept.` : 'Your expenses are kept.'
    }
    case 'merch': {
      const items = summaries?.merch?.items
      return items ? `Your ${count(items, 'item')} and their photos are kept.` : 'Your items and their photos are kept.'
    }
    case 'goals': {
      const goals = summaries?.goals?.count
      return `${goals === 1 ? 'Your goal is kept and keeps' : `Your ${goals ? count(goals, 'goal') : 'goals'} are kept and keep`} counting.`
    }
    case 'bucket_list': {
      const own = summaries?.bucketList
      const artists = own ? own.open + own.seen : 0
      return `${artists === 1 ? 'Your artist is kept.' : `Your ${artists ? count(artists, 'artist') : 'artists'} are kept.`} Alerts are paused: nothing tells you when they are added to a show.`
    }
    case 'journal': {
      const cards = summaries?.journal?.cards
      return cards ? `Your ${count(cards, 'card')} and ${cards === 1 ? 'its' : 'their'} photos are kept.` : 'Your cards and their photos are kept.'
    }
    case 'studio': return 'Your ticket stubs and festivals are kept.'
  }
}

/** The feature in a sentence of its own: "Show Goals again", "You’ve hidden your bucket list". */
export const featureInSentence = (id: FeatureId) => ({ spending: 'Spending', merch: 'Merch', goals: 'Goals', bucket_list: 'your bucket list', journal: 'your Journal', studio: 'Studio' })[id]
