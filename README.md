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

[Try the demo](https://show-tracker.emontofazzal.com/) · [Take the tour](#the-tour) · [Run it yourself](#run-it-locally) · [Changelog](CHANGELOG.md)

</div>

Show Tracker is a web app for groups of friends who go to shows together. Before a show, it knows who is going and who
has a ticket. On the night, it has the set times. Afterwards, it remembers: every show, artist and venue, collected into
a Concert Passport, badges and a recap of each year.

It runs in the browser, installs on a phone like an app, and any group can run its own copy. It began in 2025 as a
private tracker for one group of friends, who still use it.

<p align="center">
  <img src=".github/readme/themes.png" alt="The Show Tracker home page on a phone in five color themes: Monochrome light, Blacklight dark, Lemonade light, Crimson dark and Prism dark" width="100%">
</p>

<p align="center"><sub>Left to right: <b>Monochrome</b>, <b>Blacklight</b>, <b>Lemonade</b>, <b>Crimson</b> and <b>Prism</b>, each in light and dark.<br>Every picture on this page uses made-up members, artists, venues and posters.</sub></p>

## Contents

**Using it:** [Try it](#try-it) · [The tour](#the-tour) · [Install it on your phone](#install-it-on-your-phone) · [Privacy and security](#privacy-and-security)

**Running it:** [How it's built](#how-its-built) · [Run it locally](#run-it-locally) · [Deploy your own copy](#deploy-your-own-copy) · [Integrations](#integrations) · [Updating](#updating) · [Known limitations](#known-limitations)

**The project:** [Contributing](#contributing) · [License and credits](#license-and-credits)

## Try it

A **public demo** runs at **[show-tracker.emontofazzal.com](https://show-tracker.emontofazzal.com/)**, with made-up
people, shows and artwork. Continue as a member or as an administrator; no account is needed. Your changes stay in your
own browser for 24 hours, and email, uploads and music services are not connected. The demo is updated after a release,
so it can be a version behind.

It is this same application in Demo Mode, which needs no database server or hosted service, and you can
[run it on your own computer](demo/README.md) too. The original group's own site is private and by invitation.

## The tour

### Your next show, and everyone's plans

Home leads with your next show: how soon it is, who else is going, your ticket and the one thing to do next.

<p align="center">
  <img src=".github/readme/home.png" alt="The home page: the next show with how soon it is, its poster, venue, who else is going and the ticket, the member's other plans beside it, and their figures, goals and latest badges below" width="100%">
</p>

- **Going, Maybe or Not going**, with a list, a calendar and month headings that count your shows.
- **Lineups with sets, not only names:** headliners, support, back-to-back sets, and the same artist twice.
- **Tickets.** See which friends have theirs and go straight to the right ticketing site. Where you keep yours is private.
- **Guests,** if you are bringing up to five people.
- **Presales** with times, links, a reminder to the group in Discord and one in Show Tracker for
  members without a ticket.
- **Tours and festivals** as pages of their own, saying who is going to which date.
- **A show as an image**, or as text. Names appear only when you choose it, and never
  for a member who opted out.

<p align="center">
  <img src=".github/readme/shows-list.png" alt="The Upcoming shows list: a line of months, then shows with posters, lineups, who is going, and one action bar with the answer, ticket link, calendar and image" width="100%">
</p>

<p align="center">
  <img src=".github/readme/show-page.png" alt="The page of a festival day: one header with the poster, the date and how many days are left, the venue, the lineup, the member's answer and ticket, then who is going and the way into Festival Mode" width="100%">
</p>

### On the night

From the morning of a show you're going to, a **Concert** tab opens **Concert Day**: the countdown to doors, set times
with what's on now and next, your ticket, how to get there and a checklist. **I'm Here** tells your friends that you've
arrived. A festival gets **Festival Mode**, with a timetable by stage, your own plan, maps and other information.

It still works without a signal. The installed app keeps your shows of the next 30 days on your phone, to read, with
their set times and your plan.

<p align="center">
  <img src=".github/readme/phones-day.png" alt="Four phone screens: Concert Day with the countdown to doors, the live view with the set playing now and the next one, the Festival Mode timetable by stage, and festival information" width="100%">
</p>

### Every night you were there

**The Concert Passport** has a stamp for every venue you've been to, drawn from its name, its city and the date of your
first visit. A place you only plan to visit is an outline until you've been there.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/readme/passport-still.png">
    <img src=".github/readme/passport.gif" alt="The open Concert Passport: the page with the holder’s details turns over to Boston and Cambridge; a wooden hand stamp comes down on the Boston page and leaves the stamp of a fourth venue there" width="720">
  </picture>
</p>

**Badges** mark the shows you go to, the artists and venues you discover, festivals, and time with friends. They lie in
a cabinet, with an engraved place for each one still to earn. Secret ones appear only once you have them.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/readme/badges-still.png">
    <img src=".github/readme/badges.gif" alt="A new badge is revealed: the medal turns to show its front with its name, and is then put into its drawer in the cabinet" width="340">
  </picture>
</p>

**Goals and a bucket list,** both private, are drawn from the shows, faces and places that count.

<p align="center">
  <img src=".github/readme/goals.png" alt="The Goals page: a goal just reached with the poster of the show that did it, one drawn from city names, one from artists' faces, and a portrait of an artist that fills in with every show" width="100%">
</p>

**Recap** turns any year, or all of them, into posters month by month, with your most seen artist, top venue and the
group's leaderboard. Play it as a full-screen story, or save it as artwork. Artwork shows attendance only, never spending
or other members.

<p align="center">
  <img src=".github/readme/recap.png" alt="The Recap page of a year: total shows, sets, artists and venues, highlights, and a poster for each show stacked by month" width="100%">
</p>

<p align="center">
  <img src=".github/readme/phones-recap.png" alt="Four phone screens: a slide of the Recap story, its last slide, and two styles of Recap artwork" width="100%">
</p>

### Artists, venues and music

- **Artist and venue pages** open on your own history in one sentence, then your first, latest and next show, and what
  the rest of the group has seen.
- **New music** from the artists the group follows, with track lists and Apple Music links where available. Home says
  which of your shows an artist is playing.
- **Streaming profiles** on Spotify, Apple Music and SoundCloud. An artist who has none is a full artist too.
- **Search everything** with <kbd>Ctrl</kbd>+<kbd>K</kbd> or <kbd>⌘</kbd>+<kbd>K</kbd>, without tripping over accents.

<p align="center">
  <img src=".github/readme/artist-page.png" alt="An artist page that opens with the sentence You've seen this artist, the number of times, then the first, latest and next show with their posters" width="100%">
</p>

### The things around a show

- **Spending** in eight categories, with yearly totals and the cost for each artist seen. Nobody else can see it, and the
  amounts stay hidden on your own screen until you reveal them.
- **Merch:** a collection with photos, variants, prices and the show each piece came from.
- **Notifications** when a time or place changes, before your shows, before the sets you planned, and when an artist from
  your bucket list is announced. You choose each kind, in the app or as push.
- **A private calendar link** that Apple, Google or Outlook calendars can follow.
- **Community profiles** with what the two of you share: shows together, plans you both have, artists you've both seen.

Notifications outside the app, calendar links and Discord posts need [some setup](#integrations) on your own copy.

<p align="center">
  <img src=".github/readme/phones-profile.png" alt="Four phone screens: the Profile page with its sections, among them Concert Passport, Badges, Goals and Bucket list; another member's profile; a festival's group page; and saved shows without a connection" width="100%">
</p>

### Running the group

- **Accounts** with email and password, Google or Discord. Registration is **Invite only**, **Open** or **Closed**.
- **Invitations by email** or as a link to copy. New members set up on one screen and get a short welcome.
- **Administration** on a phone or a computer: shows with a recycling bin, artists and venues with merging of duplicates,
  releases, groups, members, secret badges, import and export, data checks, integrations, and a log of what was changed.

## Install it on your phone

Show Tracker is a progressive web app: nothing to download from a store. Open your group's address, sign in, then:

| Device | How |
| --- | --- |
| iPhone, iPad | **Share**, then **Add to Home Screen**. Sign in once more in the installed app |
| Android | Browser menu **⋮**, then **Install** or **Add to Home screen** |
| Computer | The install button in the address bar of Chrome or Edge; in Safari on a Mac, **File**, then **Add to Dock** |

**Settings → This app** has a button or the steps for your device. The installed app adds pull-to-refresh, the offline
copy where you need it, and push notifications on an iPhone, which Apple allows only for installed web apps
(iOS 16.4 or later).

**Without a connection** you can read your saved shows, Concert Day and Festival Mode. Changes need a connection. The
saved copy is removed when you sign out, and you can switch saving off in **Settings → This app**. Open the app once
before you leave, so the latest is on your phone.

## Privacy and security

- **You sign in with your own account.** Without one, only the account pages, the Privacy Policy and the Terms of Service
  can be read. The app asks search engines not to index it.
- **The database enforces who sees what.** Row-level security keeps your spending, goals, bucket list, Passport and the
  place of your ticket to you.
- **You decide how you're shown.** Your name on shared images and in Discord reminders follows Settings → Privacy.
- **Registration rules** are enforced when an account is created, not only by the sign-in page.
- **Every deployment is tied to its database** and refuses to start against any other ([safeguards](#safeguards-to-configure)).
- **Secrets** live in environment variables, and the scheduled endpoints require one.
- Uploaded images are checked and reduced in the browser before upload: originals up to 20 MB, uploads at most 4 MB,
  JPEG, PNG or WebP only.
- **Your device keeps** the offline copy, the pages and pictures you opened recently, your settings and app files. Signing
  out removes the copies of shows, pages and pictures. Money is never among them.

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
| Music data | [Spotify Web API](https://developer.spotify.com/documentation/web-api), Apple's public iTunes Search API and, optionally, [Songstats](https://songstats.com) |
| Email | [Resend](https://resend.com): Supabase Auth's mail (SMTP) and the app's invitation emails |
| On your device | A service worker for the installed app and the offline copy, [Web Push](https://www.rfc-editor.org/rfc/rfc8030) for notifications |
| Hosting | [Vercel](https://vercel.com), with Speed Insights |
| Tests | Node's built-in test runner, JSDOM, [PGlite](https://pglite.dev) (in-process PostgreSQL) and a throwaway local Supabase stack |

How the pieces fit:

- **`app/`** holds the pages and the API routes (`app/api/`). Signed-in sessions, profile setup and usernames are
  enforced for every request by `proxy.ts`.
- **The database does the access control.** Most reads and writes run with the member's own session, so row-level
  security and database functions decide what is allowed. The secret key never leaves the server; it is used only
  after the request has been checked, where no member session applies or a step acts across members, such as
  notifications, invitations and badge awards.
- **`supabase/migrations/`** installs the whole schema from three baseline files (structure, logic, security),
  followed by later migrations in filename order; [supabase/README.md](supabase/README.md) explains the layout and how
  to apply them.
- **Shared UI components** live in `components/ui/`; feature components in `components/`; logic in `lib/`.
- **`demo/`** builds the public demo from the same code, on PostgreSQL compiled to WebAssembly
  ([how it works](demo/README.md)). **`gateway/calendar-feed/`** is the small Cloudflare Worker behind calendar links.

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

Now sign in and choose your name and username. Settings → Administration → Registration & Members should show
**Invite only**; invite other people from there. Without invitation emails set up (see [Email](#email)), untick
**Email the invitation** and copy the link instead.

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
| `BLOB_STORE_ID` | Instead of the token, in production on Vercel | Set by Vercel when the store is connected to the project: uploads then use the project's own short-lived credentials. The token wins while it is set |
| `SUPABASE_PRODUCTION_PROJECT_REF_SHA256` | Production only | Pins a production deployment to one Supabase project |
| `RESEND_API_KEY` | For invitation emails | A [Resend](https://resend.com) sending key; without it invitations are created and their links copied by hand ([Email](#email)) |
| `EMAIL_TEST_RECIPIENTS` | Outside production | Comma-separated addresses that a Preview or local deployment may email; every other invitation email is held back. Ignored in production |
| `ACCOUNT_RECORDS_BLOB_TOKEN` | Before account deletion is turned on | Token of a second, **private** Vercel Blob store used for nothing else. It keeps a record of suspensions and deletions, without names, for the time after a restored backup; without it no account is deleted |
| `INVITATION_EMAIL_DAILY_LIMIT` | Optional | Invitation emails per rolling 24 hours, 40 by default, at most 100 |
| `NOTIFICATIONS_SCHEDULER_ACTIVE` | Optional | Set to `1` only once a scheduler is calling `/api/cron/notifications`; until then the app says that scheduled notifications aren't switched on ([Notifications](#notifications-and-push)) |
| `USAGE_LIMITS_ENFORCED` | Optional | Leave unset. What members add is only counted; set to `1` just before the limits are turned on in the database, an upload that cannot be counted is then refused for the moment |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For push | Web Push keys from `npx web-push generate-vapid-keys --json`, and a `mailto:` or https contact; push stays unavailable without them |
| `PUSHOVER_APP_TOKEN`, `PUSHOVER_USER_KEY` | Optional | Server-only [Pushover](https://pushover.net/api) application token and the one recipient's key, for operational alerts to the administrator ([lib/admin-alerts](lib/admin-alerts/README.md)) |
| `HEALTHCHECKS_PING_KEY` | Optional | Server-only ping key of a [Healthchecks.io](https://healthchecks.io) project that hears each scheduled run ([lib/monitoring](lib/monitoring/README.md)) |
| `HEALTH_CHECKS_ENABLED` | Optional | Set to `1` to let an availability monitor ask `/api/health` and `/api/health/database`; otherwise they answer 404 |
| `CALENDAR_FEED_BASE_URL` | For calendar subscriptions | The https address of your calendar gateway ([gateway/calendar-feed](gateway/calendar-feed/README.md)); unset, Settings → Calendar issues no link |
| `SONGSTATS_API_KEY` | Optional | Server-only key for the artist popularity import; without it the import is disabled and nothing else changes |
| `PIRATE_WEATHER_API_KEY` | Optional | Server-only key for the forecast on the page of a show outside the United States; without it those shows have no forecast and nothing else changes |
| `OPENROUTESERVICE_API_KEY` | Optional | Server-only key for "Find nearby" in a venue's guide (administrators only); without it stations and parking are written by hand |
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
npm run demo:check  # the public demo: its data and its tests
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
   hook to `public.hook_before_user_created`, set the minimum password length to 12 and the email code length to 6, set the Site URL to your address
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
6. **Optional:** Spotify, notifications, calendar links and Discord ([Integrations](#integrations)).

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
- **Codes.** The sign-up and password reset emails also carry `{{ .Token }}`, the six-digit code the app asks for. Set the
  email OTP length to **6** and its expiry to 3600 seconds, which is the hour the emails promise.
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

## Integrations

Everything here is optional. Until it is set up, the app says so in the place concerned.

### Spotify, Apple Music and Songstats

A [Spotify app](https://developer.spotify.com/dashboard) gives artist search, artwork and new releases. Releases are
fetched when someone refreshes them on the Music page; this repository includes no scheduler for that. Apple Music links
need no key. Matching releases to Apple Music automatically (`/api/cron/apple-music-releases`) is off until an
administrator turns it on under Settings → Administration → Integrations & Jobs. A Songstats key lets an administrator
import monthly listeners, which only order artists on the Festival Lineup artwork.

### Notifications and push

The Notification Center works by itself for the badges you earn. Show changes, reminders and bucket list alerts need a
scheduler of yours that calls `/api/cron/notifications` every five minutes with the `CRON_SECRET`. When it runs, set
`NOTIFICATIONS_SCHEDULER_ACTIVE=1`. Push also needs your own VAPID keys. [lib/notifications](lib/notifications/README.md)
has the details. A scheduled endpoint answers `401` when the secret is missing or different.

### Calendar links

A calendar app can only be given an address, so the address itself is the key to a member's shows. To keep it out of the
app's request logs, a small gateway stands in between. Deploy [gateway/calendar-feed](gateway/calendar-feed/README.md),
then set `CALENDAR_FEED_BASE_URL`. Until then Settings → Calendar issues no link.

### Discord bots

Sign-in with Discord needs only a provider in Supabase Auth. **Announcements** of shows, releases and presales are
queued by the app and posted by a separate companion bot service. An administrator chooses the server and the channel
for each kind in Integrations & Jobs. The original group's bots are not part of this repository, so a new copy has the
queue and the settings, and needs a bot of its own to post.

## Updating

Read the [changelog](CHANGELOG.md) for the versions in between, then:

1. Back up the database.
2. Apply the migrations your database does not have yet, in filename order. Never edit or repeat one that was applied, and never run the
   `baseline` files on a database that already holds the schema. `scripts/check-migration-history.mjs` lists what is missing; older migrations are
   in `supabase/migration-archive/baseline-r1/` ([how to](supabase/README.md#applying-migrations)).
3. Make the changes the changelog names, such as a new environment variable or email template.
4. Deploy the new version of the app.

The database comes first: the app expects its schema to be there.

## Known limitations

- **A hosted copy needs changes to its own source code,** because the safeguards and some texts name the original group's
  services ([Deploy your own copy](#deploy-your-own-copy)).
- **Discord announcements need a bot of your own,** and automatic release checks a scheduler of your own
  ([Integrations](#integrations)).
- **Offline is for reading.** An answer or a note made without a connection is refused, not saved for later.
- **Dates follow New York.** Years, months and "today" are counted on the US Eastern calendar. A venue can have its own
  time zone for the day and time of its shows.
- **Google and Discord sign-in aren't part of the local setup above.** The Supabase CLI can configure them
  (`[auth.external.<provider>]` in `config.toml`), but this project hasn't documented or tested that.

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); for anything larger than a fix, open an issue
first to talk it through. Please run `npm run typecheck`, `npm run lint` and `npm test` before opening a pull request,
and use made-up data in tests, screenshots and examples.

Version 1 (2025 to 2026) was one shared page behind a group password. Version 2 rebuilt it as an app with an account for
every member, and carried the group's history over. What came after is in the [changelog](CHANGELOG.md) and the
[releases](https://github.com/emonhoque/show-tracker/releases).

## License and credits

The code is under the [MIT License](LICENSE) © Emon Tofazzal.

- **Fonts:** [Satoshi](https://www.fontshare.com/fonts/satoshi) by Indian Type Foundry, downloaded from Fontshare at
  build time under its own license. Google Sans ([license](public/assets/google-sans-OFL.txt)) and the Passport's B612 Mono,
  Sacramento, Barlow Condensed and Zilla Slab are under the SIL Open Font License.
- **Icons:** [Lucide](https://lucide.dev).
- **Music data and links** come from Spotify, Apple and Songstats and stay subject to their terms. Show Tracker is an
  independent project, not affiliated with or endorsed by them, or by Discord, Google or any artist, venue or promoter.
