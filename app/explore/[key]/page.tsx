import type { Metadata } from 'next'
import Link from '@/components/PressLink'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { ExploreDemo } from '@/components/explore/ExploreDemo'
import { ExploreMark } from '@/components/explore/ExploreMark'
import { Button } from '@/components/ui/button'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { exploreGuidesFor } from '@/lib/explore/load'
import { neighbours } from '@/lib/explore/progress'
import { memberIsAdmin } from '@/lib/explore/read.server'
import { readExploreEnabledOnce } from '@/lib/auth/account'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import '../../shows/shows.css'
import '@/components/explore/explore.css'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Explore' }

// One guide (FT-0329). Rendering it records nothing: <ExploreMark> does, in the browser after the page is shown, so a prefetch never marks a guide.
export default async function GuidePage({ params }: { params: Promise<{ key: string }> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)
  if (!(await readExploreEnabledOnce(user.id))) notFound()
  const { key } = await params
  const { catalog, guides } = exploreGuidesFor(await memberIsAdmin(user.id))
  const guide = guides.find((candidate) => candidate.key === key)
  if (!guide) notFound()
  const category = catalog.categories.find((entry) => entry.key === guide.category)
  const { previous, next } = neighbours(guides, catalog, guide.key)
  return (
    <main id="main-content" tabIndex={-1} className="show-page explore">
      <PageTitleBar title={guide.title} />
      <Button asChild variant="ghost" className="w-fit"><Link href="/explore"><ArrowLeft aria-hidden="true" />Explore</Link></Button>
      <article className="explore-guide">
        {category && <p className="explore-category">{category.title}</p>}
        <p>{guide.purpose}</p>
        <section aria-labelledby="guide-steps">
          <h2 id="guide-steps">How</h2>
          <ol>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
        {guide.figures && guide.figures.length > 0 && (
          <div className="explore-figures">
            {guide.figures.map((figure) => (
              <figure key={figure.src} className="explore-figure">
                {/* eslint-disable-next-line @next/next/no-img-element -- fixed, already compressed captures with their size stated; the optimizer would only re-encode them */}
                <img src={figure.src} alt={figure.alt} width={figure.width} height={figure.height} loading="lazy" decoding="async" />
                {figure.caption && <figcaption>{figure.caption}</figcaption>}
              </figure>
            ))}
          </div>
        )}
        {guide.demo && <ExploreDemo demo={guide.demo} />}
        <section aria-labelledby="guide-example">
          <h2 id="guide-example">For example</h2>
          <p>{guide.example}</p>
        </section>
        {guide.href && <Button asChild variant="outline" className="w-fit"><Link href={guide.href}>Open it<ExternalLink aria-hidden="true" /></Link></Button>}
        <nav className="explore-pager" aria-label="Guides">
          {previous ? <Button asChild variant="ghost"><Link href={`/explore/${previous.key}`}><ArrowLeft aria-hidden="true" />{previous.title}</Link></Button> : <span />}
          {next ? <Button asChild variant="ghost"><Link href={`/explore/${next.key}`}>{next.title}<ArrowRight aria-hidden="true" /></Link></Button> : <span />}
        </nav>
      </article>
      <ExploreMark guideKey={guide.key} />
    </main>
  )
}
