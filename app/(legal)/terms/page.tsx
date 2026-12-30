import type { Metadata } from 'next'
import Link from '@/components/PressLink'
import { DEMO_UI } from '@/lib/demo/presentation'
import { DemoTerms } from '../DemoLegal'

export const metadata: Metadata = { title: 'Terms of Service' }

export default function TermsOfService() {
  // The public demo (TD-01b) has its own terms: it is not the community these terms describe.
  if (DEMO_UI) return <DemoTerms />
  return (
    <article className="legal-document">
      <header>
        <h1>Terms of Service</h1>
        <p>Last updated December 30, 2026</p>
      </header>

      <section>
        <p>
          These terms apply to your use of Show Tracker, a private application run by the EDM Adoption Clinic for
          its members. By creating an account or using Show Tracker, you agree to them. Our{' '}
          <Link href="/privacy">Privacy Policy</Link> explains how we handle your information. &ldquo;We&rdquo; means the
          group members who run Show Tracker.
        </p>
      </section>

      <section>
        <h2>Eligibility and access</h2>
        <p>Show Tracker is for members of the group. You need an invitation from an administrator to join, unless an
          administrator has opened registration, and administrators may close registration at any time. You must be at
          least 13 years old to use Show Tracker, and each account is for one person.</p>
      </section>

      <section>
        <h2>Your account</h2>
        <ul>
          <li>Give accurate information and keep your email address up to date.</li>
          <li>Keep your password and your Google or Discord account secure. You are responsible for what happens under
            your account.</li>
          <li>Tell an administrator promptly if you think someone else has used your account.</li>
          <li>If you sign in with Google or Discord, their own terms also apply to those accounts.</li>
        </ul>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <p>Use Show Tracker respectfully and only for its purpose. Do not:</p>
        <ul>
          <li>harass, threaten or impersonate anyone, or post content that is unlawful, hateful or sexually explicit;</li>
          <li>upload content you do not have the right to share, or anything harmful such as malware;</li>
          <li>access another member&rsquo;s account or administrator features without permission;</li>
          <li>probe, scrape, overload or interfere with the service or its security;</li>
          <li>use Show Tracker to advertise, sell or send spam.</li>
        </ul>
      </section>

      <section>
        <h2>Your content</h2>
        <p>You keep ownership of what you add, such as photos, your bio and notes. You allow us to store it, show it to
          members as the app describes and use it to run Show Tracker, for example to calculate badges and create recap
          artwork. Shows, venues and artists you add become part of the group&rsquo;s shared catalog, which other members
          can use and edit, and they can remain after your account is removed. Administrators may edit or remove content
          that breaks these terms or is inaccurate.</p>
      </section>

      <section>
        <h2>Event information</h2>
        <p>Show details, dates, lineups, venues and release information are entered by members or come from third-party
          services, and they can be incomplete, out of date or wrong. Always confirm details with the event organizer or
          ticket seller before you rely on them. Show Tracker is not affiliated with the artists, venues, promoters or
          services it mentions.</p>
      </section>

      <section>
        <h2>Ticketing and external links</h2>
        <p>Show Tracker does not sell tickets. Links to ticket sellers, music services and other websites are provided for
          convenience. We do not control those sites and are not responsible for their content, availability or
          policies. Any purchase you make there is between you and the seller.</p>
      </section>

      <section>
        <h2>Intellectual property</h2>
        <p>Artist names, images, album artwork and trademarks belong to their owners and are shown only to identify them.
          Show Tracker&rsquo;s source code is published under its own open-source license. These terms do not give you
          rights to other members&rsquo; content beyond using it within Show Tracker.</p>
      </section>

      <section>
        <h2>Availability and limitation of liability</h2>
        <p>Show Tracker is provided free of charge, &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. We may change,
          pause or end features, or the service as a whole, at any time, and we do not promise that it will always be
          available, error-free or that your information will be preserved, so keep your own copies of anything important.
          To the extent the law allows, we are not liable for indirect or consequential losses, or for losses arising from
          inaccurate event information, missed events, third-party sites or ticket purchases.</p>
      </section>

      <section>
        <h2>Suspension and termination</h2>
        <p>Administrators may suspend or remove an account that breaks these terms, puts other members or the service at
          risk, or no longer belongs to a member of the group. You can appeal that decision. You can stop using Show Tracker
          at any time and have your account deleted. The Privacy Policy explains how, what is deleted and what remains.</p>
      </section>

      <section>
        <h2>Changes to these terms</h2>
        <p>We may update these terms and will change the date above when we do. We will tell members about significant
          changes in the app or in the group. If you keep using Show Tracker after a change, the updated terms apply.</p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>Show Tracker is run by the EDM Adoption Clinic. For questions about these terms, contact a Show Tracker
          administrator through the group.</p>
      </section>
    </article>
  )
}
