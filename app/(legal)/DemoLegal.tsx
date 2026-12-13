// Demo Mode only (TD-01b): the privacy notice and terms of the public demo, which replace the community's own policy
// and terms there. Every statement describes the demo as built (lib/demo, docs in demo/README.md): review this page
// whenever what it describes changes (cookies, retention, hosting, outside services).
import { DEMO_REPOSITORY_URL } from '@/lib/demo/accounts'

const UPDATED = 'December 13, 2026'

export function DemoPrivacy() {
  return (
    <article className="legal-document">
      <header>
        <h1>Privacy Notice (demo)</h1>
        <p>Last updated {UPDATED}</p>
      </header>
      <section>
        <p>
          This site is a public demonstration of Show Tracker, the open-source application for tracking concerts, RSVPs,
          new music, merchandise and yearly recaps. It is not the private community where Show Tracker is used: every
          person, show, venue, artist and image here is fictional, and no real member&rsquo;s information is present.
        </p>
      </section>
      <section>
        <h2>What the demo collects</h2>
        <p>Nothing that identifies you. There is no registration, and the demo never asks for your name, email address
          or a password. You explore as one of two fictional accounts.</p>
        <p>Do not type real personal information into the demo. Anything you enter is visible only to you, but it is still
          better left fictional.</p>
      </section>
      <section>
        <h2>Where your changes are kept</h2>
        <p>Changes you make, such as RSVPs, spending, merchandise and settings, are kept <strong>in your own browser</strong>,
          in cookies the demo signs so they cannot be altered. They are not saved in a database. No other visitor can see
          them. They last up to 24 hours, until you choose Reset demo in Settings, or until you clear this site&rsquo;s cookies.</p>
      </section>
      <section>
        <h2>Cookies and local storage</h2>
        <ul>
          <li><strong>st-demo-workspace</strong>: identifies your private copy of the demo and when it started.</li>
          <li><strong>st-demo-changes</strong> (in parts): your changes, signed and compressed.</li>
          <li><strong>sb-demo-auth-token</strong> (in parts): which demo account you are using.</li>
          <li><strong>show-tracker-appearance</strong> and <strong>st-username</strong>: the account&rsquo;s theme, and a note that
            its setup is complete, so pages render correctly.</li>
        </ul>
        <p>All are first-party and HttpOnly; none is used for advertising or tracking. The application may also keep
          interface preferences and short-lived caches in your browser&rsquo;s local storage.</p>
      </section>
      <section>
        <h2>Hosting and outside services</h2>
        <p>The demo runs on Vercel, which processes each request (including your IP address) to deliver the site and may
          keep brief technical logs under its own policies. If the hosting project has Vercel Speed Insights turned on,
          anonymous page-performance measurements (the page address without its query, never your identity) are sent to
          Vercel.</p>
        <p>The demo server contacts no other service: no email is sent, and nothing is sent to Discord, Spotify, Apple
          Music or any storage service. Links to outside sites, such as the source code on GitHub, take you there only if
          you follow them.</p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>Questions about the demo: open an issue on the <a href={DEMO_REPOSITORY_URL}>Show Tracker repository</a>.</p>
      </section>
    </article>
  )
}

export function DemoTerms() {
  return (
    <article className="legal-document">
      <header>
        <h1>Terms of Use (demo)</h1>
        <p>Last updated {UPDATED}</p>
      </header>
      <section>
        <p>These terms cover this public demonstration of Show Tracker. They do not describe the private community where
          Show Tracker is used, which has its own terms.</p>
      </section>
      <section>
        <h2>What the demo is</h2>
        <p>A working copy of the application with fictional data, provided so anyone can see how it works. Outside
          services (email, Discord, Spotify, Apple Music and uploads) are not connected, and scheduled jobs do not run.
          Pages that would use them say so.</p>
      </section>
      <section>
        <h2>Fair use</h2>
        <p>Use the demo as a visitor would. Do not attempt to disrupt it, overload it with automated traffic, get around its
          limits, or reach anything other than the demo itself.</p>
      </section>
      <section>
        <h2>No guarantees</h2>
        <p>The demo is provided as is, without warranty of any kind. It may change, reset or go offline at any time, and
          your changes may be lost when it does. Do not rely on it to store anything.</p>
      </section>
      <section>
        <h2>The software</h2>
        <p>Show Tracker&rsquo;s source code is available under the MIT License in the <a href={DEMO_REPOSITORY_URL}>Show
          Tracker repository</a>. The fictional names, data and artwork in the demo are provided for demonstration only.</p>
      </section>
    </article>
  )
}
