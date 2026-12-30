/** What a deletion takes and what it leaves, in the words every page uses. */
export function WhatIsDeleted() {
  return (
    <dl className="account-fate">
      <div><dt>Deleted</dt><dd>Your profile and sign-in, your plans, tickets, spending and merch, your goals, badges and picks, and everything in your Journal and Studio.</dd></div>
      <div><dt>Stays without your name</dt><dd>Shows, artists, venues and corrections you added, because other members use them.</dd></div>
      <div><dt>Backups</dt><dd>Copies can remain in protected backups until those are replaced, normally within 90 days. They are used only to recover the service.</dd></div>
    </dl>
  )
}
