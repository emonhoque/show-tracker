import type { Metadata } from 'next'
import Link from '@/components/PressLink'
import { DEMO_UI } from '@/lib/demo/presentation'
import { DemoPrivacy } from '../DemoLegal'

export const metadata: Metadata = { title: 'Privacy Policy' }

// Every statement here describes the application as built: review this page whenever what it describes changes
// (sign-in providers, stored data, service providers, cookies, member removal).
export default function PrivacyPolicy() {
  // The public demo (TD-01b) has its own notice: it is not the community this policy describes.
  if (DEMO_UI) return <DemoPrivacy />
  return (
    <article className="legal-document">
      <header>
        <h1>Privacy Policy</h1>
        <p>Last updated December 31, 2026</p>
      </header>

      <section>
        <p>
          Show Tracker is a private, members-only application run by the EDM Adoption Clinic to track concerts,
          RSVPs, new music, merchandise and yearly recaps. This policy explains what information Show Tracker collects,
          how it is used and stored, and the choices you have. &ldquo;We&rdquo; means the group members who run Show Tracker.
        </p>
      </section>

      <section>
        <h2>Information we collect</h2>
        <p><strong>Account information.</strong> When you create an account we collect your email address, the username
          and display name you choose, and, if you add them, a profile photo, a short bio and your pronouns. If you sign up with a
          password, our authentication provider stores it in hashed form; we never see it. An administrator who invites
          you records the email address the invitation was sent to, and, if the invitation is emailed, when it was handed to
          our email provider and whether that provider accepted it. The invitation email shows the inviting administrator&rsquo;s
          display name, never their email address or any private note.</p>
        <p><strong>Google and Discord sign-in.</strong> If you sign in with Google or Discord, that provider shares your
          email address (which must be verified), an account identifier and basic profile details such as your name and
          profile picture. During setup we can offer your Google profile picture as your Show Tracker photo, and use it
          only if you choose it; a Discord picture is never used. We do not receive your Google or Discord password, and
          we do not access your contacts, messages, servers or any other data in those accounts. If you connect one of them to an
          account you already have, we keep the name and address it gives us so you can recognize it, and your Show Tracker address stays as it is.</p>
        <p><strong>What you add to Show Tracker.</strong> This includes:</p>
        <ul>
          <li>shows, venues, artists and lineups you add or edit;</li>
          <li>your RSVPs and which shows you attended;</li>
          <li>ticket status and private ticket notes, such as how you got a ticket;</li>
          <li>expenses you record for a show;</li>
          <li>your merchandise collection, including photos you upload;</li>
          <li>artists you follow, and preferences such as your theme, light or dark appearance and expense privacy;</li>
          <li>guests you are bringing, the sets you plan to see and whether you marked &ldquo;I&rsquo;m Here&rdquo;;</li>
          <li>your goals, artist bucket list, show checklists and festival expenses;</li>
          <li>your Journal, if you use it: the cards you make for shows, with their photos, words and notes;</li>
          <li>what you make in Studio, if you use it: ticket stubs of shows you went to, with your note on them, and festivals you make up;</li>
          <li>if you turn on notifications, the address your browser or phone gives us for sending them to that device;</li>
          <li>if you turn on the calendar link, a private web address for your calendar app.</li>
        </ul>
        <p>Photos taken with a phone or camera can carry data inside the file, such as where and when they were taken
          and on what device. Show Tracker removes it from posters and photos you upload, before saving them. For your Journal, your device first makes
          a smaller copy of each photo; only the photos on a card you save are kept, and the original stays with you. Posters and
          merchandise photos uploaded before this was introduced may still carry it.</p>
        <p>Badges and recaps are calculated from this activity. Show and RSVP history from the earlier version of Show
          Tracker may be linked to your account when an administrator confirms it is yours.</p>
        <p><strong>Technical information.</strong> Our hosting and database providers keep standard technical logs, such
          as IP addresses, browser type and request times, to operate and secure the service. We also measure page
          performance (load timings, device type and the page address without its query string), excluding the sign-in
          pages, the Journal and Studio.</p>
        <p><strong>How much you add.</strong> To notice misuse we count the posters and merchandise photos you upload and the shows,
          artists, venues and groups you add. What administrators add is not counted. With your account we store the time, how many,
          whether it was an image, an artist or another shared record, and whether it was over a limit, but not which record or image. For an
          image we also keep a random number, so that a repeated request is not counted twice. Such an entry counts for 24 hours. It is deleted
          when the next addition by any member is counted after that, or with your account.</p>
        <p>When a count reaches half of a limit we have set for an hour or a day, we also note the day, the limit and how high the count was,
          without your name or account. We keep these notes for at least 60 days.</p>
      </section>

      <section>
        <h2>How we use your information</h2>
        <ul>
          <li>To create and secure your account and sign you in.</li>
          <li>To show members the group&rsquo;s shows, RSVPs and attendance, and your profile.</li>
          <li>To calculate badges, statistics and recaps, and to show new releases from artists you follow.</li>
          <li>To send you the notifications you have turned on.</li>
          <li>To administer the group, keep the service working and investigate misuse.</li>
        </ul>
        <p>We do not sell your information, show advertising or use it to build advertising profiles.</p>
      </section>

      <section>
        <h2>Who can see your information</h2>
        <p>Show Tracker is shared among signed-in members. Other members can see your display name, username, profile
          photo, bio and pronouns, your RSVPs and attended shows, your ticket status for a show, how many guests you are
          bringing, the sets you plan to see, when you have marked &ldquo;I&rsquo;m Here&rdquo;, the artists you follow and the
          badges you have earned. Your email address, expenses, merchandise collection, ticket notes, goals, bucket list,
          checklists, Journal and Studio are not shown to other members.
          Administrators can see member email addresses and manage invitations, accounts and shared records.</p>
        <p>Administrators can be given total figures from the notes on how much is added, such as the highest count of a day and how often
          a limit was passed. They carry no name, but in a small group a figure may suggest who it was about. The people who run the servers
          could technically also open the entries stored with an account. Separately, administrators can see in a log of changes who added or
          changed a shared record.</p>
        <p><strong>How features are used.</strong> Full administrators, and nobody else, can see how many members use a feature and how many
          entries there are, such as &ldquo;5 members, 20 Journal cards&rdquo;, for Spending, Merch, Goals and Studio too. The figures are
          counted from what is stored anyway. They carry no name, title, text, picture or amount, but in a small group a figure may suggest who it was
          about.</p>
        <p><strong>When you were last active.</strong> Full administrators, and nobody else, can see when you last opened Show Tracker or came back to it. Only
          the latest time is kept: no history, no pages and no device. It can be up to 15 minutes old. It is part of the download of your own data, and it is
          deleted with your account.</p>
        <p><strong>Your Journal is yours alone.</strong> No page shows your cards, photos or notes to anyone else, administrators
          included, and nothing tells other members whether you have any. Full administrators see only how many members have cards, how many
          cards there are, and how much space all Journals take together. The people who run the servers hold the keys to the database and the photo store and could technically open what
          is in them; we do not do that, except when you ask for help with your own Journal or when the law requires it. A photo opens
          through a temporary address that works for at most an hour. Images you save or export from your Journal are yours to look after.</p>
        <p>The same goes for the ticket stubs and festivals in Studio: only you see them. They are kept as your choices and words, and no
          picture of them is stored.</p>
        <p>Posters, profile photos and merchandise photos are stored as files at unlisted web addresses: anyone who has the exact address of an image
          can open it. A calendar link works the same way: anyone who has it can read the shows it lists, so keep it to
          yourself. You can turn it off or replace it in the app.</p>
      </section>

      <section>
        <h2>Service providers</h2>
        <p>We rely on these providers to run Show Tracker. Each processes information only as needed for its service and
          under its own privacy policy:</p>
        <ul>
          <li><strong>Supabase</strong>: database, authentication and the private store for Journal photos.</li>
          <li><strong>Resend</strong>: delivery of invitations and account emails, such as confirmations, password resets
            and security notices. Open and click tracking is not used.</li>
          <li><strong>Vercel</strong>: hosting, storage for posters, profile and merchandise photos, and page performance measurement.</li>
          <li><strong>Google</strong> and <strong>Discord</strong>: sign-in, if you choose them.</li>
          <li><strong>Apple</strong>, <strong>Google</strong> and <strong>Mozilla</strong>: delivery of notifications to
            your device, by the service your browser or phone uses.</li>
          <li><strong>Cloudflare</strong>: delivery of the calendar link to your calendar app.</li>
          <li><strong>Spotify</strong> and <strong>Apple Music</strong>: artist, artwork and release information. We send
            them artist names and searches, not your personal information.</li>
          <li><strong>Songstats</strong>: artist popularity figures. We send it artist identifiers only.</li>
          <li><strong>National Weather Service</strong>: the forecast on the page of an upcoming show in the United States. We
            send it the location of the show&rsquo;s city only, nothing about you.</li>
          <li><strong>Pirate Weather</strong>: the same forecast for a show outside the United States. We send it the location of
            the show&rsquo;s city only, nothing about you. Its forecasts are made from the data of public weather agencies, mainly the
            European Centre for Medium-Range Weather Forecasts (ECMWF), the German Weather Service (DWD), Environment and Climate
            Change Canada and the US agency NOAA.</li>
          <li><strong>openrouteservice</strong> (HeiGIT): stations, parking and walking times near a venue, looked up when an
            administrator writes the venue&rsquo;s guide. We send it the location of the venue only, nothing about you.</li>
        </ul>
        <p>Show pages can link to ticket sellers and music services. We do not share your information with them, and
          what you do on their sites is covered by their own policies.</p>
      </section>

      <section>
        <h2>Cookies and local storage</h2>
        <p>Show Tracker uses only the cookies it needs to work:</p>
        <ul>
          <li>authentication session cookies that keep you signed in;</li>
          <li>short-lived cookies used while you reset your password, connect a way to sign in or appeal a suspension;</li>
          <li>a cookie that remembers you have finished account setup;</li>
          <li>a cookie that remembers your theme and appearance.</li>
        </ul>
        <p>Your browser&rsquo;s storage also keeps some display settings, cached application files, your upcoming shows for
          use without a connection, and copies of pages and pictures you opened recently, so pages load faster. A Journal card you have not finished is kept, with its
          photos, only in the browser you made it in. We do not
          use advertising or cross-site tracking cookies. Signing out ends your session and removes your shows, pages,
          pictures and unfinished Journal cards from the device, after a warning if there are any; clearing your browser data removes the rest.</p>
      </section>

      <section>
        <h2>How your information is stored and protected</h2>
        <p>Your information is stored with Supabase and Vercel and is sent over encrypted connections. Database access
          rules limit each member to their own private records, and administrator functions require an administrator
          account or a permission an administrator gave. No service can promise perfect security, so please use a strong, unique password and tell an
          administrator if you suspect someone else has used your account.</p>
      </section>

      <section>
        <h2>Retention and account deletion</h2>
        <p>We keep your information while your account exists. You can view and change your profile, preferences and
          records in the app at any time.</p>
        <p><strong>Deleting your account.</strong> You can schedule it in Settings, Account, with a code we send to your email address.
          Your account is closed at once: you are signed out on other devices, and other members no longer see you. It is deleted 14 days later. Until then you
          can sign in to download your information or keep your account. An administrator can also schedule a deletion; you can appeal it, and nothing
          is deleted while your appeal is open. If you are suspended, a deletion waits until an administrator has reviewed it, and you hear the new date first. While Settings does not show &ldquo;Delete account&rdquo; yet, ask an administrator: they then remove the account at
          once, and your username stays reserved. Answers you had claimed from the first version of Show Tracker then stay in the show history under the name
          they were saved with.</p>
        <p><strong>What is deleted.</strong> Your sign-in, profile and profile photo, preferences, RSVPs, tickets, expenses, merchandise, followed artists, goals, badges and
          picks, your Journal and what you made in Studio, and the messages you sent with corrections or an appeal. You can join again later with the same address, as a new
          member without your earlier history.</p>
        <p><strong>What stays, without your name.</strong> Shows, venues and artists you added remain in the group&rsquo;s catalog, and administrative
          records keep the action but not who you were. What an administrator wrote as a reason is kept as written. If you tell us why you are leaving,
          we keep your words, not your name or the date, and administrators see them only together with those of others. Merchandise photo files can remain
          in storage at their unlisted addresses until they are cleaned up.</p>
        <p><strong>Discord announcements.</strong> Announcements posted before your account was deleted may still include your name.</p>
        <p><strong>Backups.</strong> Copies remain in protected backups until those are replaced, normally within 90 days; the newest backup is always kept.
          Backups are used only to recover the service, and accounts that were deleted are deleted again before a restored copy is used. For that we keep
          a scrambled account number, without your name or address. When you ask for a code to appeal a suspension, we keep a scrambled form of your network
          address for about a day, to limit how many codes are sent. Technical logs expire on the schedule of our providers.</p>
        <p>Photos you take off a Journal card, or delete with it, leave the store about a day later. A Journal card or a ticket stub stays yours when
          the show itself is deleted.</p>
      </section>

      <section>
        <h2>Your requests</h2>
        <p>You can download a copy of your information in Settings, Account. We note when you did, to limit how often it
          can be done, never what was in it. To ask for a correction, or to ask a question about this policy,
          contact an administrator. We will respond as soon as we reasonably can.</p>
      </section>

      <section>
        <h2>Children</h2>
        <p>Show Tracker is not intended for anyone under 13, and we do not knowingly collect information from
          children under 13.</p>
      </section>

      <section>
        <h2>Changes to this policy</h2>
        <p>We will update this page when Show Tracker&rsquo;s handling of information changes, and change the date
          above. We will tell members about significant changes in the app or in the group.</p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>Show Tracker is run by the EDM Adoption Clinic. For privacy questions or requests, contact a Show
          Tracker administrator through the group. See also our <Link href="/terms">Terms of Service</Link>.</p>
      </section>
    </article>
  )
}
