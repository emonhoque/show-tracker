// Signs a browser page in through the demo's chooser, for verify.mjs and smoke.mjs, and says what took how long.
//
// The first sign-in of a server starts its database, so it is the slowest step of a visit. The limit counts for the click, which waits for the
// page it opens, and again for the address of that page: these are the 30 seconds the browser library always applied to the click.
export const SIGN_IN_MS = 30_000

/** `say` gets one line: the answer to the sign-in and each page it led to, with the seconds since the click. Also when the sign-in fails. */
export async function signIn(page, base, role, say = console.log) {
  await page.goto(`${base}/auth/login`)
  const began = Date.now(), steps = []
  const seconds = () => `${((Date.now() - began) / 1000).toFixed(1)} s`
  const answered = (response) => {
    const request = response.request()
    if (request.isNavigationRequest() || request.method() === 'POST') steps.push(`${request.method()} ${new URL(response.url()).pathname} ${response.status()} after ${seconds()}`)
  }
  page.on('response', answered)
  let outcome = 'not signed in'
  try {
    await page.getByRole('button', { name: role === 'admin' ? /Continue as an administrator/ : /Continue as a member/ }).click({ timeout: SIGN_IN_MS })
    await page.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: SIGN_IN_MS })
    outcome = 'signed in'
  } finally {
    page.off('response', answered)
    say(`     ${outcome} as ${role} after ${seconds()}: ${steps.join(', ') || 'no answer from the server'}`)
  }
}
