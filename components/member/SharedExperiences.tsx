import Link from '@/components/PressLink'
import { formatInTimeZone } from 'date-fns-tz'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { SharedTally } from '@/components/member/SharedTally'
import { artistPath } from '@/lib/entities'
import type { ProfilePlan, SharedExperiences as Shared } from '@/lib/member-profile-read'
import { zoneOfShow } from '@/lib/show-calendar'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'

/** Plans both have answered with Going or Maybe. */
export const plansTogether = (plans: readonly ProfilePlan[]) => plans.filter((plan) => plan.mine === 'going' || plan.mine === 'maybe')

/** Whether there is anything to say about the two of them; otherwise the page has no such section at all. */
export const haveSomethingInCommon = (shared: Shared | null, plans: readonly ProfilePlan[]): shared is Shared =>
  !!shared && (shared.count > 0 || shared.artists.total > 0 || plansTogether(plans).length > 0)

/** Both going is a plan; a Maybe on either side is said in words, never shown as if it were settled. */
function answers(plan: ProfilePlan, name: string) {
  if (plan.status === 'going' && plan.mine === 'going') return 'You’re both going'
  if (plan.status === 'maybe' && plan.mine === 'maybe') return 'You both said maybe'
  return plan.status === 'going' ? `${name} is going, you said maybe` : `You’re going, ${name} said maybe`
}

const month = (show: { date_time: string; venue_time_zone?: string }) => formatInTimeZone(show.date_time, zoneOfShow(show.venue_time_zone), 'MMMM yyyy')

function sentence(shared: Shared, next: readonly ProfilePlan[]) {
  const latest = shared.recent[0]
  if (shared.count > 1 && shared.first && latest) return `From ${shared.first.title} in ${month(shared.first)} to ${latest.title} in ${month(latest)}.`
  if (shared.count > 0) return null
  if (next.some((plan) => plan.status === 'going' && plan.mine === 'going')) return 'Your first one is already planned.'
  if (next.length > 0) return 'The first one is still a maybe.'
  return `You have both seen ${shared.artists.total === 1 ? '1 artist' : `${shared.artists.total} artists`}, just never at the same show.`
}

/** What the viewer and this member have in common. Only the parts that have something in them are there. */
export function SharedExperiences({ shared, plans, name }: { shared: Shared; plans: readonly ProfilePlan[]; name: string }) {
  const next = plansTogether(plans)
  const { count, recent, artists } = shared
  const said = sentence(shared, next)
  return (
    <section className="member-shared" aria-labelledby="member-together">
      <div className="member-together">
        <h2 id="member-together">
          {count > 0 ? <><b>{count.toLocaleString('en-US')}</b> {count === 1 ? 'show' : 'shows'} together</> : 'No shows together yet'}
        </h2>
        {count > 0 && <SharedTally count={count} />}
        {said && <p>{said}</p>}
      </div>

      {next.length > 0 && (
        <div className="member-next">
          <h3>Next together</h3>
          <ul>
            {next.slice(0, 2).map((plan) => (
              <li key={plan.id}>
                <Link href={showPath(plan)} prefetch={false}>
                  <ProfilePoster show={plan} sizes="(min-width: 1000px) 104px, 76px" eager />
                  <span className="member-show-text">
                    <time dateTime={plan.date_time}>{formatUserTime(plan.date_time, '', plan.venue_time_zone)}</time>
                    <span className="member-title">{plan.title}</span>
                    <span className="member-place">{plan.venue} · {plan.city}</span>
                    <span className="member-answer" data-settled={plan.status === 'going' && plan.mine === 'going' ? '' : undefined}>{answers(plan, name)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {/* A phone shows one of them, a wider screen two (member-profile.css). */}
          {next.length > 1 && <p className="member-quiet member-more-narrow">and {next.length - 1} more below</p>}
          {next.length > 2 && <p className="member-quiet member-more-wide">and {next.length - 2} more below</p>}
        </div>
      )}

      {recent.length > 0 && (
        <div className="member-last">
          <h3>Last together</h3>
          <ul>
            {recent.map((show) => (
              <li key={show.id}>
                <Link href={showPath(show)} prefetch={false}>
                  <ProfilePoster show={show} sizes="96px" />
                  <span className="member-title">{show.title}</span>
                  <time dateTime={show.date_time}>{formatUserTime(show.date_time, '', show.venue_time_zone).replace(/^\w+ /, '')}</time>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {artists.total > 0 && (
        <div className="member-artists">
          <h3>You’ve both seen</h3>
          <p>
            {artists.named.map((artist, index) => (
              <span key={artist.artistId ?? artist.name}>
                {index > 0 && (index === artists.total - 1 ? ' and ' : ', ')}
                {artist.artistId ? <Link href={artistPath({ id: artist.artistId })} prefetch={false}>{artist.name}</Link> : artist.name}
              </span>
            ))}
            {artists.total > artists.named.length && ` and ${artists.total - artists.named.length} more`}
          </p>
        </div>
      )}
    </section>
  )
}
