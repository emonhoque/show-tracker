# Local real-Auth verification

`npm run test:auth` starts a throwaway Supabase stack (real GoTrue, PostgREST, Postgres and a local mail inbox) from
`supabase/migrations`, drives the registration policy and the Before User Created hook through the real Auth endpoint,
then removes the stack. Docker and the Supabase CLI are required; the first run pulls images.

```
npm run test:auth             # about 3 minutes; exits non-zero if a check fails; stops the stack when done
npm run test:auth -- --keep   # leaves the stack running afterwards
                              # stop it: supabase stop --no-backup --workdir .local/auth-stack
```

**What it covers.** Invite only, Open and Closed; email verification and recovery through the local inbox; member
provisioning; invitation preservation; legacy-identity isolation; existing-member recovery while Closed; concurrent policy
changes and in-flight registration; the stale-revision `409` answer; a member reading only their own badges through the real Data API (LR-11b, B-22); and that the fresh database was built from
exactly the repository migrations (the baseline and its roll-forward files).
**ACL guard (LR-50 to LR-56).** Also checks privileges, on this stack because it keeps Supabase's broad local default
privileges (the worst case; hosted is narrower). Every non-owner privilege on a table, column, sequence, routine and the
`private` schema must be on the allowlist at the top of `localreg.mjs`, so a *new* object with default privileges is
flagged; hard rules (RLS, invoker-only views, no materialized views, no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, no PUBLIC
routine execution, fixed `search_path` on SECURITY DEFINER) hold whatever the allowlist says. Controlled negative tests
(each rolled back) show omitted revokes and tampering are caught; a positive control shows a correct migration passes. A
migration that adds an object the application uses must add its deliberate privileges to the allowlist in the same change
(rules: `docs/v2/DATABASE.md` section 2).
**Accounts that are held (LR-190 to LR-196, `held-accounts.mjs`).** Suspension, planned deletion, appeals and sign-in methods through the
application's own code, the real Auth server and the real Storage service: old tokens, codes from the mailbox, the deletion by the scheduled
job, and connecting an account. Discord is a made-up server that this run starts; the application's own emails are caught, not sent.
**What it is not.** Hosted verification. The real Google and Discord cannot run on a local stack, and the hosted Auth version and
mail provider are not compared. The application is not run against it and the hosted-project guard
(`lib/supabase/project-guard.ts`) is untouched.

**Safety.** The project id is `st-local-reg-test` and the ports are 54420 to 54429, so an existing local Supabase project
is not touched. Everything is created under the git-ignored `.local/auth-stack/` (a copy of `config.toml` here and of the
migrations).

**Several runs at once (slots).** `ST_AUTH_SLOT=<n>` (a whole number, 0 to 99; default 0) makes a run use a complete,
separate stack: project id `st-local-reg-test-<n>` (so its own containers, network and volume), ports `54420 + 10n` to
`54429 + 10n`, folder `.local/auth-stack-<n>` and its own results file. The run's `config.toml` is this file with the project id and the
seven ports rewritten (it fails if it cannot). A run starts and removes only its own slot, so two runs in different slots do not
share or clean up anything of each other's. Choose distinct slots yourself (PowerShell: `$env:ST_AUTH_SLOT = 1; npm run test:auth`; Bash:
`ST_AUTH_SLOT=1 npm run test:auth`); two runs in the same slot still collide, by design. CI uses slot 0. All addresses are `example.test`, passwords are generated per run, and API keys are read from
`supabase status` at run time and never printed or stored. The script refuses any address except its own slot's API address (`127.0.0.1:54421` in slot 0) and
never reads `.env.local`.

It is not part of `npm test`, because it needs Docker. Results are written to `.local/auth-stack/lr-results.json`.
Pulled images stay in the Docker image cache; `docker rmi` them if you want the space back.

`config.toml` is the stack's configuration: email confirmation on, the hook bound to
`pg-functions://postgres/public/hook_before_user_created`, a 12-character password minimum (the hosted value and the
application's rule, `lib/auth/password-policy.ts`), relaxed rate limits. It contains no secrets.
