// Preloaded into every test process: `node --test --import ./tests/helpers/env/test-env-guard.mjs` (see `npm test`).
// Stops the run if the environment holds a hosted credential, removes application variables, and refuses network
// access to anything but this machine. The rules and their tests: test-env-policy.mjs, tests/infrastructure/test-env-guard.test.mjs.
import { assertTestEnvironment, scrubApplicationEnvironment, guardedFetch } from './test-env-policy.mjs'

assertTestEnvironment(process.env)
scrubApplicationEnvironment(process.env)
if (!globalThis.fetch?.guarded) globalThis.fetch = guardedFetch(globalThis.fetch)
// Node's channel between threads keeps a test's process waiting for ever; the browser's, which the application opens (lib/kept/store.ts),
// ends with its page. A test that needs one brings its own.
delete globalThis.BroadcastChannel
