// How a PWA file is classified before anyone has looked at it. First match wins. A status given here is a DEFAULT: the ledger
// stores it with the rule's name ("rule"), and every report counts it apart from a decision somebody made ("reconciled").
// When in doubt a rule says pending: a file wrongly pending costs a minute, a file wrongly left out costs a feature.

/** What an entry may say. `converted`: native code stands for the file. `settled`: nothing more has to be written. */
export const STATUSES = {
  'pending': { label: 'Pending' },
  'in-progress': { label: 'In progress' },
  'ported': { label: 'Ported', converted: true, settled: true, needs: ['native'] },
  'verified': { label: 'Verified', converted: true, settled: true, needs: ['native', 'evidence'] },
  'shared': { label: 'Shared', converted: true, settled: true },
  'replaced': { label: 'Replaced', converted: true, settled: true, needs: ['native', 'differences'] },
  'consolidated': { label: 'Consolidated', converted: true, settled: true, needs: ['native'] },
  'backend-only': { label: 'Backend only', settled: true },
  'web-only': { label: 'Web only', settled: true, needs: ['differences'] },
  'deferred': { label: 'Deferred', needs: ['differences'] },
}

/** Files that are no part of the application a member uses. They are counted in the report, never listed. */
export const OUTSIDE = [
  [/^native\//, 'the native app itself'],
  [/^(tests|scripts|demo|gateway|\.github)\//, 'tests, tooling, demo data and the separate calendar worker'],
  [/^[^/]*\.(md|json|mjs)$|^(LICENSE|env\.example|tsconfig\.json|\.[^/]+)$/, 'root documents and tool configuration'],
  [/^(app|lib|components|public)\/(.*\/)?[^/]+(\.md|-OFL\.txt)$/, 'documents and licence texts'],
]

/** Folders followed as one entry: their content is many pictures or migrations, and only "did it change" matters. */
export const GROUPS = ['public/achievements/', 'public/explore/', 'public/assets/brand/v1/splash/', 'public/dev-ui-kit/', 'supabase/']

export const RULES = [
  ['ui-kit', 'web-only', /^(app\/dev\/|public\/dev-ui-kit\/)/, 'the development catalogue, never shown to members'],
  ['web-shell', 'web-only', /^public\/(sw\.js|install-capture\.js|robots\.txt|browserconfig\.xml|favicon\.ico|assets\/.*(manifest|favicon|mstile|android-chrome|apple-touch-icon|splash\/).*)$|^app\/opengraph-image/, 'browser, crawler and Home Screen plumbing'],
  ['database', 'backend-only', /^supabase\//, 'database and Auth configuration'],
  ['api', 'backend-only', /^app\/api\/.*$/, 'an API route: stays on the server, its answers are a contract'],
  ['server-config', 'backend-only', /^(proxy|next\.config|instrumentation)\.ts$/, 'server configuration and the session proxy'],
  ['server-module', 'backend-only', (path, text) => /^(app|lib|components)\//.test(path) && (/\.server\.tsx?$/.test(path) || /^import ['"]server-only['"]/m.test(text)), 'server-only code'],
  ['app', 'pending', /^(app|components|lib|content|public)\/|^instrumentation-client\.ts$/, 'application code and assets'],
]

const hit = (test, path, text) => (typeof test === 'function' ? test(path, text) : test.test(path))

export const groupOf = (path) => GROUPS.find((group) => path.startsWith(group)) ?? null
export const outside = (path) => OUTSIDE.find(([pattern]) => pattern.test(path))?.[1] ?? null
/** The default of a file, or null when no rule names it: then `check` fails until a rule does. */
export function classify(path, text = '') {
  const rule = RULES.find(([, , test]) => hit(test, path, text))
  return rule ? { status: rule[1], rule: rule[0] } : null
}
