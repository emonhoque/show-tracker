import type { CommunityFact } from '@/lib/entity-history'
import './entity-page.css'

/** Everyone's figures on an artist or venue page: one quiet list, beside the name on a wide screen and under the upcoming shows on a phone. */
export function CommunityFacts({ facts }: { facts: readonly CommunityFact[] }) {
  if (facts.length === 0) return null
  return (
    <section className="entity-facts" aria-label="Community">
      <dl>
        {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
  )
}
