// `npm run typecheck`: generate Next.js's route and page types, then run the TypeScript compiler.
//
// Next declares the global `PageProps`, `LayoutProps` and route types in `.next/types`, which is git-ignored
// build output (WP-01, DEC-336). A fresh clone has none, so a bare `tsc --noEmit` fails until `next typegen` or a
// build has run. Running both here keeps the one command reproducible everywhere (a clean clone, CI, a developer
// machine) without a separate prerequisite step.
//
// `next typegen` loads next.config.ts, and that file fails closed unless the Supabase and cron variables are present
// and well formed. Type generation needs none of their values, so it receives loopback placeholders (the same ones
// the CI build uses). They override whatever the shell or `.env.local` holds: the real values are never read by
// this step, and it cannot reach a hosted project. Nothing here is written outside the git-ignored `.next/`
// directory and `next-env.d.ts`.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const placeholders = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ciplaceholder0000000000',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SECRET_KEY: 'sb_secret_ciplaceholder00000000000000',
  CRON_SECRET: 'ci-placeholder',
  BLOB_READ_WRITE_TOKEN: '', // defined but empty: a token in `.env.local` is not consulted
}

function run(label, script, args, env) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`typecheck: ${label} failed`)
    process.exit(result.status ?? 1)
  }
}

run('type generation', require.resolve('next/dist/bin/next'), ['typegen'], { ...process.env, ...placeholders })
run('the TypeScript compiler', require.resolve('typescript/bin/tsc'), ['--noEmit', ...process.argv.slice(2)], process.env)
