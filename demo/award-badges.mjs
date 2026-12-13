// Demo snapshot step (TD-01b): awards the synthetic members' achievement badges at build time, with the application's
// own badge backfill (lib/badges.ts backfillAllUsers, origin "backfill", so nothing is celebrated as new). Without this a
// visitor's first page load would award them, which costs time and most of the visitor's change-cookie budget.
//
// Runs the backfill through the demo engine itself (the same translator, roles and RLS a deployed demo uses), collects
// the changes in one journal and makes that journal permanent in the database the snapshot is built from. Called by demo/build-snapshot.mjs; returns null
// (the build keeps the snapshot without pre-awarded badges) when the step cannot run, and says why.
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let hooksRegistered = false

/**
 * Awards every member's badges in `target`, the open database the snapshot in `<buildRoot>/demo/.build` was dumped
 * from. `root` is the repository (the application sources). Returns the counts, or null when nothing was changed.
 */
export async function awardBadges(target, root, buildRoot = root) {
  const adminStub = `export function createSupabaseAdminClient() { return globalThis.__demoBadgeClient }`
  if (!hooksRegistered) {
    hooksRegistered = true
    // Registered after the TypeScript loader, so these run first (the most recently registered hook resolves first).
    await import(pathToFileURL(join(root, 'tests/helpers/app/load-app-typescript.mjs')).href)
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === 'server-only') return { shortCircuit: true, url: 'data:text/javascript,export {}' }
        if (specifier === '@/lib/supabase/admin') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(adminStub) }
        return nextResolve(specifier, context)
      },
    })
  }

  const previousDir = process.cwd()
  process.chdir(buildRoot) // the engine reads <cwd>/demo/.build when it loads
  try {
    const engine = await import(`${pathToFileURL(join(root, 'lib/demo/engine.ts')).href}?bake=${Date.now()}`)
    if (engine.currentShiftDays() !== 0) {
      console.warn('Demo snapshot: badges not pre-awarded (the build date is not in the anchor week)')
      await engine.closeDemoDatabase()
      return null
    }
    const { createClient } = await import('@supabase/supabase-js')
    const { DEMO_SUPABASE_URL, DEMO_SECRET_KEY } = await import(pathToFileURL(join(root, 'lib/supabase/project-guard.ts')).href)
    const { emptyJournal } = await import(pathToFileURL(join(root, 'lib/demo/journal.ts')).href)

    let journal = emptyJournal()
    const fetch = async (input, init = {}) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (!url.pathname.startsWith('/rest/v1/')) throw new Error(`award-badges: unexpected request ${url.pathname}`)
      const text = request.body ? await request.text() : ''
      const result = await engine.executeRest({
        method: request.method,
        url: new URL(url.pathname.slice('/rest/v1/'.length) + url.search, `${DEMO_SUPABASE_URL}/rest/v1/`),
        headers: request.headers,
        body: text ? JSON.parse(text) : null,
        role: 'service_role',
        claims: { role: 'service_role' },
        journal,
      })
      journal = result.journal
      return result.response
    }
    globalThis.__demoBadgeClient = createClient(DEMO_SUPABASE_URL, DEMO_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch },
    })
    const badges = await import(`${pathToFileURL(join(root, 'lib/badges.ts')).href}?bake=${Date.now()}`)
    const summary = await badges.backfillAllUsers()
    if (summary.failed || !summary.totalNewBadges) {
      console.warn(`Demo snapshot: badges not pre-awarded (${summary.failed} failed, ${summary.totalNewBadges} awarded)`)
      await engine.closeDemoDatabase()
      return null
    }
    await engine.closeDemoDatabase()
    await engine.persistJournal(target, journal)
    return { members: summary.processed, awards: summary.totalNewBadges }
  } catch (error) {
    console.warn(`Demo snapshot: badges not pre-awarded (${error instanceof Error ? error.message : error})`)
    return null
  } finally {
    delete globalThis.__demoBadgeClient
    process.chdir(previousDir)
  }
}
