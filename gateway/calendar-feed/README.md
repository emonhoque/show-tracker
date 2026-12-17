# Calendar gateway (personal Going calendar subscription, FT-0053)

A Cloudflare Worker that stands between a member's calendar application and Show Tracker. It exists for one reason: a
calendar application can only be given a URL, so the member's credential has to be in that URL, and **a URL served by
Show Tracker's own host is written, path and query included, to that host's request logs**. The gateway moves the
credential out of the application's URL space. Show Tracker never serves, receives or logs a URL that contains it.

```
Calendar app ──GET https://<gateway>/feed/<token>.ics──▶ Worker ──GET https://<app>/api/calendar/feed
                                                                    Authorization: Bearer <token> ──▶ Show Tracker ──▶ database
```

- The Worker reads the token from its own path and calls the application's one fixed route with it in an `Authorization`
  header. No incoming path, query, cookie, referrer or other header is forwarded; redirects are refused; nothing is cached.
- The application accepts the credential from that header **alone**. A token in the application's URL gets 401.
- Every failure is a bodiless answer that reveals nothing: a malformed path, an unknown, replaced or revoked token (404);
  an application fault (503 with `Retry-After`).
- It holds no secret, no database access and no state, and it never logs (`worker.mjs` has no `console` call;
  `wrangler.toml` turns Workers Logs off).
- Cost: none. The free `workers.dev` plan allows 100,000 requests a day; a few members polling hourly use a few hundred.

## Status

**Integrated and switched off; the gateway is not deployed.** The feature is in the V2.1 branch and its migration is on hosted
development (MIG-074, `20261219150000_calendar_feed.sql`, 2026-12-17), but `CALENDAR_FEED_BASE_URL` is set nowhere, so Settings →
Calendar says subscriptions are not switched on and issues nothing, and the feed route answers 404 to everyone. The application
never falls back to a URL of its own. Deploying the Worker and setting that variable are hosted-configuration changes that need the
owner's approval (AGENTS.md section 4), and **the telemetry checks below are an activation gate**: the variable is set for real
members only after they pass (DEC-627).

## Deployment boundaries

- The Worker is deployed by hand with `wrangler`; no pipeline, secret or Vercel setting is involved, and nothing in the application
  imports this folder. It is not part of the application build or any serverless bundle.
- `/gateway` is listed in `.vercelignore`, so a Vercel CLI upload does not carry it. A Git-based deployment clones the repository
  as a whole (ignore files do not apply to it), but the build traces only what the application imports, so the folder is never part
  of a deployed function. Changes under `gateway/` run the full test plan (no rule names the path).
- The only application-side switch is `CALENDAR_FEED_BASE_URL` (forbidden in Demo Mode). The only application-side route is
  `/api/calendar/feed`, the one path the session proxy lets through without a session.

## Deploying (owner)

1. Cloudflare account (free). From this folder: `npx wrangler login`, then `npx wrangler deploy`. The Worker is named
   `show-tracker-calendar`; its address is `https://show-tracker-calendar.<your-subdomain>.workers.dev`. Nothing else is
   created: no domain, no zone, no route, no secret.
2. `UPSTREAM_ORIGIN` in `wrangler.toml` is the application the Worker calls (production by default). It is the one setting
   to change for another environment, and it must stay an `https` origin with no path or query.
3. In Vercel, set **`CALENDAR_FEED_BASE_URL`** to the Worker's address (an `https` origin, no path) for the environment
   that should offer subscriptions. Unset, the feature stays off. The application refuses a value that is its own host.
4. The migration `20261219150000_calendar_feed.sql` (the table, four functions and one added statement in the consolidation
   function) is on hosted development. `V2 Prod` needs it too, through the normal sequence (pin, a verified backup, precheck,
   apply, readback with `operations/migrations/mig-081-*.sql`), **before** step 3 is done for production.

## What must be checked after deploying (telemetry, not code): the activation gate

The code cannot show what the platforms record. After step 3 and before the owner tells any member, with a synthetic token and
the owner's own account only (every member can turn subscriptions on as soon as the variable is set, so keep this window short
and unannounced, and unset the variable at once if anything below fails):

- **Cloudflare:** the Worker has Workers Logs, Logpush, Tail and traces **off**; the dashboard shows no request URLs for
  `show-tracker-calendar`; the Worker is on `workers.dev` only (a custom domain adds zone analytics, WAF events and
  Logpush, which do record paths). Send one request to a made-up token and one to a real test token, then search the
  Cloudflare dashboard (Workers metrics, Security Analytics, Logs) for the token text.
- **Vercel:** the same two requests appear in Runtime Logs only as `/api/calendar/feed` with no query and no token; search
  Runtime Logs and any Log Drain for the token text. The `Authorization` header is not logged by Vercel by default; confirm.
- **Supabase:** API logs show an RPC call with the **digest**, never the token.

A token that does appear in any of these is a blocker: rotate every credential (`delete from private.calendar_feed_credentials`
revokes all) and remove the setting.

## Verification the owner can do with real devices

The tests prove the feed (an ICS file the standards accept) and the whole path from URL to database. They cannot show that a
particular calendar application accepts and refreshes it. On a physical device, once deployed:

| Application | Subscribe | Check |
| --- | --- | --- |
| Apple Calendar, iPhone and Mac | "Open in Apple Calendar", or Add Subscribed Calendar | the Going shows appear; change an RSVP and use the app's refresh (Mac: right-click the calendar → Refresh) |
| Google Calendar, web and Android | Other calendars → From URL | the shows appear; Google refreshes on its own schedule (often hours, up to about a day): note when a change arrives, do not expect it at once |
| Outlook on the web and desktop | Add calendar → Subscribe from web | the shows appear; Microsoft refreshes on its own schedule |

"A calendar app last checked your link" in Settings → Calendar is the proof that a real application fetched the feed. It is
recorded at most every 30 minutes and says nothing about when that application shows changes.

## Rollback

Unset `CALENDAR_FEED_BASE_URL` (the whole feature turns off at once: no link is issued and the feed answers 404 to every
credential; set it again and existing links work again) and, to remove the gateway itself, `npx wrangler delete`. Revoke all credentials with `delete from private.calendar_feed_credentials`.
