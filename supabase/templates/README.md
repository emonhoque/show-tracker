# Supabase Auth email templates

The Show Tracker versions of the emails Supabase Auth sends (B-122, DEC-466 D-7). They follow the approved Claude Design
handoff "Show Tracker emails" and are generated from [`lib/email/auth-templates.ts`](../../lib/email/auth-templates.ts).
The invitation email is not here: the application sends it through Resend ([`lib/email/invitation.ts`](../../lib/email/invitation.ts)).

Do not edit the `.html` files by hand. Change the source, then run:

```sh
node scripts/email-templates.mjs                      # rewrites this folder
node scripts/email-templates.mjs --check              # fails if this folder is out of date (also a test)
node scripts/email-templates.mjs --preview .local/email-previews   # previews with sample values, for a browser
```

The local real-Auth suite (`npm run test:auth`) keeps Supabase's default templates on purpose: it reads the default
`/auth/v1/verify` links from its local inbox. Do not point `tests/local-auth/config.toml` at these files.

## Templates

Each file goes in the Supabase dashboard under **Authentication → Emails**: the subject into **Subject heading**, the whole file
into **Message body** (Source). `MANIFEST.json` lists the same subjects with each file's SHA-256.

| File | Dashboard template | Type | Subject | Variables |
| --- | --- | --- | --- | --- |
| `confirm-signup.html` | Confirm sign up | Authentication | `{{ .Token }} is your Show Tracker code` | `.SiteURL`, `.TokenHash`, `.Token`, `.Email` |
| `reset-password.html` | Reset password | Authentication | Reset your Show Tracker password | `.SiteURL`, `.TokenHash`, `.Token`, `.Email` |
| `change-email.html` | Change email address | Authentication | Confirm the change to your Show Tracker email | `.SiteURL`, `.TokenHash`, `.Email`, `.NewEmail` |
| `reauthentication.html` | Reauthentication | Authentication | Your Show Tracker verification code | `.SiteURL`, `.Token` |
| `password-changed.html` | Password changed | Security notification | Your Show Tracker password was changed | `.SiteURL`, `.Email` |
| `email-changed.html` | Email address changed | Security notification | Your Show Tracker sign-in email was changed | `.SiteURL`, `.Email`, `.OldEmail` |
| `identity-linked.html` | Identity linked | Security notification | *(see below)* sign-in was added to your Show Tracker account | `.SiteURL`, `.Email`, `.Provider` |
| `identity-unlinked.html` | Identity unlinked | Security notification | *(see below)* sign-in was removed from your Show Tracker account | `.SiteURL`, `.Email`, `.Provider` |

The two identity subjects begin with the provider's name, spelled from the lower-case value Supabase sends:

```
{{ if eq .Provider "google" }}Google{{ else if eq .Provider "discord" }}Discord{{ else }}{{ .Provider }}{{ end }} sign-in was added to your Show Tracker account
{{ if eq .Provider "google" }}Google{{ else if eq .Provider "discord" }}Discord{{ else }}{{ .Provider }}{{ end }} sign-in was removed from your Show Tracker account
```

If a test email shows the braces instead of the name, the dashboard did not evaluate the subject: use "A sign-in method was
added to your Show Tracker account" and "A sign-in method was removed from your Show Tracker account" instead (no approval needed:
this is the wording of each email's page title).

**Not changed.** Magic link and Invite user are not used by V2 (sign-in is by password, Google or Discord; invitations are the
application's own). Leave their live templates as they are. MFA and phone notifications are out of scope (D-6).

## What the templates rely on

- Every link goes to the existing handler, `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>`, with
  `signup`, `recovery` or `email_change`. Confirming an address never signs anyone in, and a recovery link keeps its isolated
  session (AUTH-D02). Do not switch to `{{ .ConfirmationURL }}`.
- Opening one of these links changes nothing: the page shows a button, and pressing it uses the token, so a mail scanner that
  follows links first cannot spend it (FT-0013). Supabase's stock templates (`{{ .ConfirmationURL }}`) are verified by Auth on the
  first request and have no such protection: install these files wherever that matters.
- The confirmation and reset emails also show `{{ .Token }}`, the code the sign-up and reset pages ask for. It must have 6 digits
  (Authentication → Providers → Email, email OTP length). Install these two before the application version that asks for a code: an
  earlier version ignores the code, and a later one cannot be used with the old emails except through their link.
- "Expires in 1 hour" is the email OTP expiry, 3600 seconds (Authentication → Providers → Email, DR-022). If that setting
  changes, change the wording in the source and regenerate.
- Site URL must be the environment's own address (production: `https://edmadoptionclinic.org`).
- No scripts or web fonts, and one image: the logo at `https://edmadoptionclinic.org/assets/brand/v1/email-logo-56.png`
  (FC-052). That address is permanent, because sent emails point at it: keep the file published, also after a rollback. Light
  colors inline with dark overrides for clients that support them.

## Installing (hosted development first, then production after approval)

1. **Keep the live versions for rollback.** For each template above, copy the current subject and message body from the
   dashboard into a private file outside the repository (for example `.local/phase-9/post-launch/email-delivery/live-templates/<project>/`),
   one file per template, before changing anything.
2. Paste each subject and file. Save each template.
3. Turn on **Identity linked** and **Identity unlinked** notifications (Security notifications). Leave Password changed and
   Email address changed on (D-6).
4. Send a test of each one that can be triggered: sign up with a listed test address, request a password reset, change an
   email address, link and unlink a provider on a test account. Check subject, links and both color schemes.
5. Read back: open each template again and compare it with the file (or its SHA-256 in `MANIFEST.json`).

**Rollback:** paste the saved live versions back and save. Nothing else depends on these templates.
