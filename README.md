<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/logo-dark.png">
    <img src=".github/readme/logo-light.png" alt="Show Tracker" width="380" height="100">
  </picture>
</h1>

**An open-source app for keeping track of the concerts you go to with your friends.**

[![Latest release](https://img.shields.io/github/v/release/emonhoque/show-tracker?label=release)](https://github.com/emonhoque/show-tracker/releases/latest)
[![CI](https://github.com/emonhoque/show-tracker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/emonhoque/show-tracker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

</div>

Show Tracker is a web app for groups of friends who go to shows together. It keeps everything in one place: what's
coming up and who's going, who has tickets, what everyone has seen, the artists and venues behind it all, new music
from the artists the group follows, and a look back at every year. It runs in the browser, installs on a phone like an
app, and any group can run its own copy.

Show Tracker began in 2025 as a private tracker for one group of concert-going friends, who still use it, and grew over
two major versions into the app described here.

<p align="center">
  <img src=".github/readme/themes.png" alt="The Show Tracker home screen on a phone in five colour themes: Monochrome light, Blacklight dark, Lemonade light, Crimson dark and Prism dark" width="100%">
</p>

<p align="center"><sub>Left to right: <b>Monochrome</b> (light), <b>Blacklight</b> (dark), <b>Lemonade</b> (light), <b>Crimson</b> (dark) and <b>Prism</b> (dark).<br>All screenshots use made-up members, artists, venues and posters.</sub></p>

## Contents

- [Try it](#try-it)
- [What it does](#what-it-does)
- [From version 1 to version 2](#from-version-1-to-version-2)
- [Privacy and security](#privacy-and-security)
- [How it's built](#how-its-built)
- [Run it locally](#run-it-locally)
- [Deploy your own copy](#deploy-your-own-copy)
- [Known limitations](#known-limitations)
- [Contributing](#contributing) · [License](#license)

## Try it

- **Run your own copy:** start with [Run it locally](#run-it-locally), then [Deploy your own copy](#deploy-your-own-copy).
- **A public demo** of this version runs at [show-tracker.emontofazzal.com](https://show-tracker.emontofazzal.com/),
  with made-up people, shows and artwork. Continue as a member or as an administrator; no account is needed. Your
  changes stay in your own browser for 24 hours, and email, uploads and music services are not connected
  ([how the demo works](demo/README.md)).
- The original group's own instance is private and invitation-only, so there is no public sign-up to try.

## What it does

### Plans and RSVPs

- **Upcoming, Past and Calendar** views of every show, with search, filters by RSVP and by person, and a detailed or
  compact layout that each device remembers. Any member can add a show.
- **A page for every show** with its poster, full lineup (headliners, support and local acts), venue, notes, who's
  going, tickets and links to Spotify, Apple Music and the group's photo album.
- **Going, Maybe or Not going** for upcoming shows. After the show, Going counts as attended, and **I went** lets you
  correct it either way.
- **Guests.** Say how many guests you're bringing, from one to five. It's only a number beside your name.
- **Sets, not only artists.** A lineup can mark a back-to-back set, list the same artist twice and label a set, such
  as a Detox set. After a show you were going to, **Which sets did you see?** on Home lets you say which ones you
  caught, or that you weren't there. Your counts follow, and a show is still one show.
- **Tickets without the chaos.** Say whether you've secured your ticket, see a ticket icon next to each friend who has
  one, and jump straight to the right ticketing site. Where you keep your ticket stays private to you.
- **Presales on the show page:** times, links and optional shared codes, with a reminder to the group in Discord shortly
  before each one starts.
- **Add to calendar** (Google Calendar or an `.ics` file). The Shows calendar has a month and a week view that mark your
  own RSVPs, and you can **filter upcoming shows by your ticket**.
- **Share a show** as a ready-made image in portrait, square or story format. It can list who is going by first name,
  which stays off until the person making the image turns it on and never names a member who opted out. **Copy info**
  gives the same details as text.
- **A warning about similar shows** when you add one with the same artist, venue and day. It never stops you saving.

<p align="center">
  <img src=".github/readme/phones-show.png" alt="Four phone screens: the Shows calendar in month view, a show page with its header and Concert Day entry, Your plan with the RSVP control, ticket and Bringing guests counter, and the show image window with Show who is going switched on" width="100%">
</p>

<p align="center"><sub>Left to right: the week calendar, a show page, guests and the show image with names switched on.</sub></p>

<p align="center">
  <img src=".github/readme/shows-list.png" alt="The Upcoming shows list with the Detailed and Compact switch beside the results count: shows with posters, headliner and support lineups, who is going or maybe, one segmented Going, Maybe and Not going control and the member's own ticket, and a collapsed two-stop tour group" width="100%">
</p>

<p align="center">
  <img src=".github/readme/show-page.png" alt="A show page on a computer: a header with the poster, date, venue, who is going and actions, a Concert Day entry, the lineup, Your plan with the RSVP control, the member's own ticket and the Bringing guests prompt, who is going, a Presales section and a hidden expenses panel" width="100%">
</p>

### On the day

- **Event Companion.** From the morning of a show you're going to until it's over, a Concert tab appears in the
  navigation, opening Concert Day (Festival Mode for a festival): the countdown to doors, the schedule with what's on now
  and next, your ticket, how to get there, what to know before you go, who is going and a private checklist. "I'm Here"
  lets your friends know you've arrived and switches the page to a live view, with the next set up front and the
  schedule below; the title opens the details, where I'm Here shows as checked and one press undoes it.
- **Notification Center.** One page lists what Show Tracker told you: the badges you earn and, once scheduled
  notifications are on, show changes (a time or place that moved) and reminders. Mark items read or dismiss them, and
  choose in Settings → Notifications what appears. Scheduled notifications and push need a scheduler and keys of your
  own ([Known limitations](#known-limitations)).
- **Calendar subscription.** A private link that Apple, Google or Outlook calendars follow, so the shows you're going to
  appear in your own calendar. It needs a small gateway of your own and is off until you set one up
  ([Known limitations](#known-limitations)).

<p align="center">
  <img src=".github/readme/phones-day.png" alt="Four phone screens of Concert Day for a show happening tonight: the countdown to doors with the I'm Here button; the live view after pressing I'm Here, with the next set and the schedule; the show's details opened to show I'm Here checked, with a press to undo; and who is going" width="100%">
</p>

<p align="center">
  <img src=".github/readme/phones-settings.png" alt="Four phone screens: the Settings list with each category's saved state, Notifications with the in-app and push switches per category, the Notification Center with an unread badge, and Settings, Account with the profile rows and the Install Show Tracker button" width="100%">
</p>

<p align="center"><sub>The Event Companion, then Settings, notification preferences, the Notification Center and Account.<br>Settings lists what is saved now; features that need setup say so plainly instead of promising delivery.</sub></p>

### Artists, venues and music

- **Artist pages** with every show the group has seen them at, what's coming up, recent releases with track lists,
  your own history next to the group's, and links to Spotify and Apple Music.
- **Artists who aren't on Spotify** are full artists too, not just a name on a poster.
- **Spotify and SoundCloud links.** Any member can see which Spotify profile an artist is linked to and replace it by
  searching Spotify; a profile that already belongs to another artist can't be chosen, and every change is recorded in
  the audit log. Administrators can add a SoundCloud link.
- **Venue pages** with the venue's history with the group and a map link.
- **Groups** tie related shows together, such as a tour run or a festival weekend, while every show still counts on
  its own. A multi-day festival page shows one lineup, with the days each act plays.
- **Music:** new releases from the artists the group tracks, with release types, collaborators, track lists and
  Apple Music links where available.
- **Search everything** with <kbd>Ctrl</kbd>+<kbd>K</kbd> or <kbd>⌘</kbd>+<kbd>K</kbd>: shows, artists, venues,
  groups and members, without tripping over accents.

<p align="center">
  <img src=".github/readme/artist-page.png" alt="An artist page with the member's and the group's statistics, a recent release and past shows" width="100%">
</p>

### Your concert life

- **A home page about you:** your next show with a countdown, what you're going to, your numbers (shows, sets and
  artists) for this year or all time, newly earned badges and fresh releases. A small, optional card can remind you to
  add a profile photo and a bio, and you can close it for good.
- **Spending per show** in eight categories (ticket, travel, merch, food and drink, lodging, parking, rideshare and
  other), with yearly totals, cheapest and priciest shows, and cost per artist seen. Nobody else can see your amounts,
  and they stay hidden on screen until you reveal them.
- **A merchandise collection** with photos, variants, prices, signed and limited-edition items, where you bought each
  piece and which show it came from, plus search, filters and totals.
- **Badges** for the shows you go to, the artists and venues you discover, festivals and tours, special experiences,
  time with friends and your collection. Many come in tiers, locked ones show how close you are, and secret ones only
  appear once you earn them.
- **Member profiles** with a photo, username, optional pronouns, short bio, numbers, upcoming plans and the shows you
  attended together, visible only to signed-in members.

<p align="center">
  <img src=".github/readme/home.png" alt="The home page: a welcome line, your next show with its countdown, four equal activity figures (shows attended with its festival days, sets seen, unique artists, badges earned), a dated list of upcoming shows and the most recent badges" width="100%">
</p>

<p align="center">
  <img src=".github/readme/badges.png" alt="The Badges page: discovered achievements, recently earned badges and tiered milestone tracks with progress" width="100%">
</p>

### Looking back

- **Recap** for any year, or **All time**: your shows, sets, artists, venues, busiest months, favourite night, streaks
  and longest break, beside the group's leaderboard.
- **Story mode** plays your year as full-screen slides.
- **Recap artwork** in three styles and three sizes, ready to share, with posters you choose to keep, leave out or put
  first. It shows attendance, artists and venues only: never spending, tickets or other members. An optional switch,
  off by default, adds your own place in the group's ranking and nobody else's.
- **Copy a summary** of your year as text.

<p align="center">
  <img src=".github/readme/recap.png" alt="The Recap page for 2026: total shows, sets, artists, venues, shows per month and community rank, with highlights such as the first show, latest show and most seen artist" width="100%">
</p>

<p align="center">
  <img src=".github/readme/phones-recap.png" alt="Four phone screens: the Recap hero with shows, sets, artists and venues, the story's top artists slide reading 23 sets from 9 artists, the story's wrap-up slide, and the Recap artwork window with the Year in Numbers poster selected" width="100%">
</p>

<p align="center"><sub>Recap, story mode and the artwork window.</sub></p>

### Running the group

- **Individual accounts** with email and password, Google or Discord sign-in. Registration is **Invite only**,
  **Open** or **Closed**, set by an administrator.
- **Invitations by email.** An administrator invites someone by address: the app emails the single-use signup link,
  and the link can always be copied instead. A pending or expired invitation can get a new link, which replaces the
  old one. Invitation emails have a daily limit, shown on the page.
- **A short welcome tour** of seven steps for new members, shown once after they choose a username and replayable from
  Settings → Account.
- **Administration** in Settings for shows (deleting moves a show to a recycling bin, singly or up to 100 at a time),
  artists (including merging duplicates), releases, venues (other names, merging duplicates), groups, registration and
  members (including removal), secret badges, a bulk show importer, integrations and jobs (including the Discord
  server and where each kind of announcement goes), data checks that open the matching list, and an audit log of
  administrative changes.

### Everywhere you are

- **Five colour themes:** Monochrome, Blacklight, Lemonade, Crimson and Prism (marked experimental). Each comes in light
  and dark, follows your device by default and is remembered with your account.
- **Installable** on phones and computers from the browser. The installed app adds pull-to-refresh and scroll-to-top.
- **Phone-first layouts** built on accessible components, with full-screen poster viewing.
- **Privacy Policy and Terms of Service** pages, readable without an account.

## From version 1 to version 2

Version 1 (2025 to 2026) was a single shared page behind a group password: a list of shows with RSVPs, a release
radar, spending, merch, badges and a year-end recap.

Version 2 rebuilds the same idea as a proper multi-member app. Everyone has their own account; every show, artist, venue,
group and member has a page; the home screen is personal; tickets and spending have privacy rules enforced by the
database; badges and Recap were redesigned; and the interface was redrawn around phones and themes. The original
group's history from version 1 carried over. The details are in the [changelog](CHANGELOG.md) and the
[2.0.0 release notes](https://github.com/emonhoque/show-tracker/releases/tag/v2.0.0).

Version 2.1 (December 2026) added back-to-back and repeat sets, the Event Companion, the Notification Center,
presales, guests, calendar subscriptions, a recycling bin for shows, duplicate-artist merging and a refreshed welcome
tour. Version 2.1.6 (December 2026) was a visual refinement release: a calmer Home, Shows list, Settings, account menu,
onboarding and Offline page, with no new feature and no migration. Its details are in the [changelog](CHANGELOG.md).

## Privacy and security

- Every member signs in; there is no shared password. Without a session you can reach only the account pages under
  `/auth/` (sign-in, sign-up, password recovery, email verification and the sign-in callbacks) and the Privacy Policy
  and Terms of Service. The scheduled endpoints under `/api/cron/` also answer without a session but require the
  endpoint secret. The app asks search engines not to index it.
- **Row-level security** decides who can read and change each row in the database, so private details such as spending
  and where you keep your ticket are visible only to you.
- **You decide how you're shown.** Names on shared show images and in Discord reminders follow each member's own setting
  in Settings → Privacy, and pronouns are visible only to signed-in members.
- Registration rules are enforced by the database at account creation, not only by the sign-in screens.
- Scheduled and maintenance endpoints require a secret token. Secrets live only in environment variables.
- Every deployment is pinned to the database it may use and refuses to start against any other
  ([safeguards](#safeguards-to-configure)).
- Uploaded images are checked and reduced in the browser before upload: originals up to 20 MB, uploads at most 4 MB,
  JPEG, PNG or WebP only.

Found a security problem? Please report it privately through
[GitHub's private vulnerability reporting](https://github.com/emonhoque/show-tracker/security/advisories/new), not in a
public issue. [SECURITY.md](SECURITY.md) explains what to include.

## How it's built

| Layer | Technology |
| --- | --- |
| App | [Next.js](https://nextjs.org) 16 (App Router) and [React](https://react.dev) 19 with TypeScript |
| Interface | [Tailwind CSS](https://tailwindcss.com) 4, [Radix UI](https://www.radix-ui.com) primitives, [Lucide](https://lucide.dev) icons, [Recharts](https://recharts.org) |
| Data and sign-in | [Supabase](https://supabase.com): PostgreSQL with row-level security, database functions, Auth |
| Images | [Vercel Blob](https://vercel.com/docs/vercel-blob), resized in the browser before upload |
| Music data | [Spotify Web API](https://developer.spotify.com/documentation/web-api) and Apple's public iTunes Search API |
| Email | [Resend](https://resend.com): Supabase Auth's mail (SMTP) and the app's invitation emails |
| Hosting | [Vercel](https://vercel.com), with Speed Insights |
| Tests | Node's built-in test runner, JSDOM, [PGlite](https://pglite.dev) (in-process PostgreSQL) and a throwaway local Supabase stack |

How the pieces fit:

- **`app/`** holds the pages and the API routes (`app/api/`). Signed-in sessions, profile setup and usernames are
  enforced for every request by `proxy.ts`.
- **The database does the access control.** Most reads and writes run with the member's own session, so row-level
  security and database functions decide what is allowed. The secret key never leaves the server; it is used only
  after the request has been checked, where no member session applies or a step acts across members, such as
  scheduled release checks, invitations and badge awards.
- **`supabase/migrations/`** installs the whole schema from three baseline files (structure, logic, security),
  followed by later migrations in filename order; [supabase/README.md](supabase/README.md) explains the layout and how
  to apply them.
- **Shared UI components** live in `components/ui/`; feature components in `components/`; logic in `lib/`.

**Environments are kept apart.** A production deployment accepts only the database named by
`SUPABASE_PRODUCTION_PROJECT_REF_SHA256`. Preview and development deployments accept only the development databases
listed in `lib/supabase/project-guard.ts`, never production. Local runs accept a local Supabase stack or one of those
development databases. CI uses no secrets at all: the tests refuse hosted credentials and block network access outside
the machine, the build uses loopback placeholders, and the sign-in suite runs on a throwaway local stack.

## Run it locally

### You'll need

- [Node.js](https://nodejs.org) 24
- [Docker](https://www.docker.com) and the [Supabase CLI](https://supabase.com/docs/guides/local-development) (3.x)
  for a local database
- Optional: a [Spotify app](https://developer.spotify.com/dashboard) (client ID and secret) for artist search and new
  releases

### Set up

```bash
git clone https://github.com/emonhoque/show-tracker
cd show-tracker
npm install
```

**Start a local database.** The repository ships the stack configuration its sign-in tests use (email confirmation,
the registration hook, a 12-character password minimum). Copy it, then give your copy its own `project_id`, because
`npm run test:auth` starts and removes a stack under the original name:

```bash
cp tests/local-auth/config.toml supabase/config.toml   # git-ignored
# edit supabase/config.toml: project_id = "show-tracker-local"
supabase start                                         # applies supabase/migrations
supabase status -o env                                 # prints API_URL, PUBLISHABLE_KEY and SECRET_KEY
```

The API is then at `http://127.0.0.1:54421` and Supabase Studio at `http://127.0.0.1:54423`; `supabase status` lists
every address, including the local mail inbox. `npm run test:auth` uses the same ports, so run `supabase stop` before
that suite.

**Configure the app.** Copy `env.example` to `.env.local` and fill it in:

```env
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54421
SUPABASE_URL=http://127.0.0.1:54421
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY from supabase status>
SUPABASE_SECRET_KEY=<SECRET_KEY from supabase status>
CRON_SECRET=<any long random string>
```

**Run it:**

```bash
npm run dev    # http://127.0.0.1:3000
```

A local stack is always accepted, so local development needs none of the
[deployment safeguards](#safeguards-to-configure) changed.

The first `npm run dev` or build downloads the Satoshi font from Fontshare and checks its fingerprint.

**Create the first account.** A new database starts **invite only** with no administrator. Open registration just
long enough to add yourself, then close it again before doing anything else:

1. In Studio's SQL editor, open registration for a moment:

   ```sql
   update private.registration_policy set mode = 'open', revision = revision + 1, updated_at = now();
   ```

2. In Studio → Authentication → Users → **Add user** → **Create new user**, enter your email and a password of at
   least 12 characters, and leave **Auto confirm user** ticked.
3. Straight away, put registration back to invite only and make the account an administrator:

   ```sql
   update private.registration_policy set mode = 'invite_only', revision = revision + 1, updated_at = now();
   insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';
   ```

Now sign in and choose your look, display name and username. Settings → Administration → Registration & Members
should show **Invite only**; invite other people from there. Without invitation emails set up (see [Email](#email)),
untick **Email the invitation** and copy the link instead.

### Environment variables

`env.example` is the reference.

| Variable | Needed | What it's for |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL` | Always | The Supabase API address |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Always | Supabase publishable key (`sb_publishable_…`) |
| `SUPABASE_SECRET_KEY` | Always | Supabase secret key (`sb_secret_…`), server only |
| `CRON_SECRET` | Always | Protects the scheduled and maintenance endpoints; the app won't start without it |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | For music features | Spotify artist search and new-release checks; the app runs without them |
| `BLOB_READ_WRITE_TOKEN` | For uploads | Vercel Blob token for posters, merchandise and profile photos (see [Deploy your own copy](#deploy-your-own-copy)) |
| `SUPABASE_PRODUCTION_PROJECT_REF_SHA256` | Production only | Pins a production deployment to one Supabase project |
| `RESEND_API_KEY` | For invitation emails | A [Resend](https://resend.com) sending key; without it invitations are created and their links copied by hand ([Email](#email)) |
| `EMAIL_TEST_RECIPIENTS` | Outside production | Comma-separated addresses that a Preview or local deployment may email; every other invitation email is held back. Ignored in production |
| `INVITATION_EMAIL_DAILY_LIMIT` | Optional | Invitation emails per rolling 24 hours, 40 by default, at most 100 |
| `DISCORD_BOT_API_URL` | Optional | Companion Discord bot; used only by a production deployment |
| `NOTIFICATIONS_SCHEDULER_ACTIVE` | Optional | Set to `1` only once a scheduler is calling `/api/cron/notifications`; until then Settings → Notifications and the Notification Center say scheduled notifications aren't switched on |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For push | Web Push keys from `npx web-push generate-vapid-keys --json`, and a `mailto:` or https contact; push stays unavailable without them |
| `CALENDAR_FEED_BASE_URL` | For calendar subscriptions | The https address of your calendar gateway ([gateway/calendar-feed](gateway/calendar-feed/README.md)); unset, Settings → Calendar issues no link |
| `NEXT_PUBLIC_BADGE_IMAGE_BASE`, `NEXT_PUBLIC_BASE_URL` | Optional | Badge artwork base URL; target of `scripts/backfill-badges.mjs` |

Only the modern Supabase keys are accepted; the legacy `anon` and `service_role` variables are refused.
`npm run verify:supabase-env` checks a hosted configuration without printing any value.

### Test

```bash
npm test            # database, security, migration, route and component tests on synthetic data
npm run typecheck
npm run lint
npm run test:auth   # real sign-in flows on a throwaway local Supabase stack (needs Docker, about 3 minutes)
npm run build
```

The tests never touch a hosted project. More in [tests/README.md](tests/README.md) and
[tests/local-auth/README.md](tests/local-auth/README.md).

## Deploy your own copy

Every deployment runs against its own database and its own image store. Setting one up has two parts: the services
the app needs, and a few safeguards that tie the code to those services. The safeguards protect a deployment from
reaching the wrong database or storing images from an untrusted source. Point them at your own services; don't
remove or bypass them.

> [!IMPORTANT]
> A separate hosted copy currently needs changes to **its own source code**, not only environment variables. The
> allowed development databases (`lib/supabase/project-guard.ts`) and the trusted image store (`lib/blob-store.ts`
> and the image checks in the database) name this project's services. Change them to name yours and keep the checks
> in place. A local stack needs none of this.

### What you need

1. **A Supabase project.** Apply the files in `supabase/migrations/` to an **empty** project, in filename order,
   following [supabase/README.md](supabase/README.md). In the Supabase dashboard, bind the **Before User Created** Auth
   hook to `public.hook_before_user_created`, set the minimum password length to 12, set the Site URL to your address
   and add `https://<your-address>/auth/callback` as a redirect URL. Google and Discord sign-in need those providers
   configured in Supabase Auth. Create the first administrator as in [Run it locally](#run-it-locally), using the
   dashboard's SQL editor and Users page, before you share the address with anyone.
2. **Email for that project** ([below](#email)).
3. **A Vercel Blob store** and its read-write token, for posters, merchandise and profile photos.
4. **Hosting.** The app is set up for [Vercel](https://vercel.com): import your repository, add the
   [environment variables](#environment-variables), and keep "Automatically expose System Environment Variables" on.
   Other Next.js hosts can run `npm run build && npm start`; image uploads still need Vercel Blob or a replacement.
5. **Your own name.** The app's title and description in `app/layout.tsx`, the Privacy Policy and Terms of Service
   in `app/(legal)/`, and the sender, group name and help line of the emails in `lib/email/layout.ts` name the original
   group. Replace them with your own, then run `node scripts/email-templates.mjs` to regenerate the email templates.
6. **Optional:** a Spotify app for artist search and new releases, and a scheduler for release checks (below).

### Email

Supabase Auth sends the sign-up confirmation, password reset, email change and security notice messages; the app
itself sends invitation emails. For a hosted project:

- Keep **Confirm email** on. Members can't sign in until they've confirmed their address.
- Set up **custom SMTP** in the project's Authentication settings. Supabase's built-in sender is only for trying
  things out: it delivers only to your Supabase organisation's team members and is heavily rate-limited
  ([Supabase docs](https://supabase.com/docs/guides/auth/auth-smtp)).
- Install the email templates from [supabase/templates/](supabase/templates/README.md) in the project's Authentication
  settings, with the subjects listed there, and turn on the **Identity linked** and **Identity unlinked** security
  notifications. The templates point their links at the app's email-link handler, with `signup`, `recovery` or
  `email_change` as the type. If you write your own instead, keep that link, for example for Reset password:

  ```text
  {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery
  ```

  Password reset relies on this; the default template link bypasses the handler.
- **Invitation emails** go through [Resend](https://resend.com)'s API from a domain you have verified there. Set
  `RESEND_API_KEY` to a key with sending access only; it can be the same key you use as the SMTP password. Turn off
  open and click tracking for the domain. Outside production only the addresses in `EMAIL_TEST_RECIPIENTS` receive
  invitation emails, so testing can't reach real people. The app records only that the provider accepted a message,
  never that it was delivered.

On a local stack nothing is sent anywhere: messages land in the local mail inbox that `supabase status` lists.

### Safeguards to configure

These live in your copy of the code and configuration. Each names the services one deployment may use; set them to
yours.

| Safeguard | Where | What to set |
| --- | --- | --- |
| Production database pin | `SUPABASE_PRODUCTION_PROJECT_REF_SHA256` | The SHA-256 of your production project's reference. A production deployment refuses to start without it, or against any other project. `node --env-file=<private file> scripts/verify-supabase-env.mjs --print-hash` prints it from a file holding your project's address. |
| Development databases | Allowed list in `lib/supabase/project-guard.ts` | The hash of each hosted database your Preview deployments or local runs use, if any. Local stacks need no entry. Leave the blocked list as it is. |
| Trusted image store | `lib/blob-store.ts` and the image checks in the database | Your store, in both places; for the database, with a migration of your own that replaces the image checks. The app refuses a token for any other store; without a token it runs, but uploads are refused. |
| Deployment kind | `VERCEL_ENV` | Set by Vercel; it decides whether the production pin applies. On another host, set `VERCEL_ENV=production` together with the pin. |
| Endpoint secret | `CRON_SECRET` | A long random string, also given to your scheduler. The app won't start without it. |

**New releases.** Spotify releases are fetched when someone refreshes them in the app; this repository includes no
scheduler for it. Automatic Apple Music matching for releases (`/api/cron/apple-music-releases`) is off until an
administrator turns it on under Settings → Administration → Integrations & Jobs. A scheduled or maintenance endpoint
answers `401` when the secret is missing or differs between the caller and the deployment.

## Known limitations

- **Discord announcements need the companion bot.** Sign-in with Discord works on its own. Show, release and presale
  announcements are queued by the app and delivered by the original group's companion Discord bot, which is not part
  of this repository.
- **Scheduled notifications and push are off out of the box.** Show-change alerts, reminders, the after-the-show prompt
  and Web Push need a scheduler that calls `/api/cron/notifications`, plus `NOTIFICATIONS_SCHEDULER_ACTIVE=1` and,
  for push, your own VAPID keys. Until then the Notification Center holds only the badges you earn, and says so.
- **Calendar subscriptions are off out of the box.** They need the gateway in `gateway/calendar-feed` deployed and
  `CALENDAR_FEED_BASE_URL` set; Settings → Calendar issues no link without it.
- **Release checks are not scheduled out of the box.** The included workflow is switched off; without a scheduler, new
  music appears when someone refreshes releases on the Music page.
- **Offline use is limited.** When there's no connection the installed app shows an offline screen; shows and other
  data are not stored for offline reading.
- **Google and Discord sign-in aren't part of the local setup above.** The documented local configuration enables
  email and password only. The Supabase CLI can configure OAuth providers for a local stack
  (`[auth.external.<provider>]` in `config.toml`, with your own client credentials), but this project hasn't
  documented or tested that; both providers are set up and used on hosted projects.

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); for anything larger than a fix, open an issue
first to talk it through. Please run `npm run typecheck`, `npm run lint` and `npm test` before opening a pull request,
and use made-up data in tests, screenshots and examples.

Release history: [CHANGELOG.md](CHANGELOG.md) and [GitHub Releases](https://github.com/emonhoque/show-tracker/releases).

## License

[MIT](LICENSE) © Emon Tofazzal
