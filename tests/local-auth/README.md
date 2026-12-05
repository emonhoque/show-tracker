# Local real-Auth verification

A throwaway Supabase stack (real GoTrue, PostgREST, Postgres and a local mail inbox) built from `supabase/migrations`,
and a script that drives the registration policy and the Before User Created hook through the real Auth endpoint.

**What it is.** Local real-Auth verification: Invite only, Open and Closed, email verification and recovery through the
local inbox, member provisioning, invitation preservation, legacy-identity isolation, concurrent policy changes and
in-flight registration. It also checks that the fresh database includes MIG-017 and MIG-018.
**What it is not.** Hosted verification. Google and Discord cannot run on a local stack, and the hosted Auth version and
mail provider are not compared. The application is not run against it, and the hosted-project guard
(`lib/supabase/project-guard.ts`) is untouched.

```
npm run auth-stack:start     # Docker and the Supabase CLI are required; first start pulls images
npm run test:local-auth      # about 3 minutes; exits non-zero if a check fails
npm run auth-stack:stop      # removes only this project's containers and volumes
```

**Safety.** The project id is `st-local-reg-test` and the ports are 54420 to 54429, so an existing local Supabase project
is not touched. Everything is created under the git-ignored `.local/auth-stack/`. All addresses are `example.test`, all
passwords are generated per run, and API keys are read from `supabase status` at run time and never printed or stored. The
script refuses to run against any address except `127.0.0.1:54421`. It never reads `.env.local`.

It is not part of `npm test`, because it needs Docker. Results are written to `.local/auth-stack/lr-results.json`.
Images pulled by the first start stay in the Docker image cache; remove them with `docker rmi` if you want the space back.

`config.toml` is the stack's configuration: email confirmation on, the hook bound to
`pg-functions://postgres/public/hook_before_user_created`, relaxed rate limits. It contains no secrets.
