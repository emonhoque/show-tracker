# The porting ledger

`ledger.json` is the one record of how far the native app covers the PWA. It is written by a command, reviewed in a diff, and needs
only Node 22 or later and Git. Run everything from any folder: `node native/porting/ledger.mjs help`, or `npm run ledger -- help` in `native/`.

## What it holds

**`files`**: one entry for each application file of the PWA at the baseline commit. Large folders of pictures and `supabase/` are one
entry each. **`surfaces`**: one entry for each place a member can open: pages, sign-in handlers, old addresses that redirect, tabs,
dialogs, menus and view switchers. **`addresses`**: destinations that no route answers, each with the reason why that is right.

The two are counted apart on purpose. A converted file says that code was written. Only a `verified` surface, with its evidence, says
that a member can use the thing.

| Status | Meaning | Must be recorded with it |
| --- | --- | --- |
| `pending` | Nobody has started | |
| `in-progress` | Being converted | |
| `ported` | A native file does its work | `native` |
| `verified` | Ported, and proven to work | `native`, `evidence` |
| `shared` | The native app uses the same platform-independent code | |
| `replaced` | Something else does its work natively | `native`, `differences` |
| `consolidated` | Its work went into a native file together with others | `native` |
| `backend-only` | Stays on the server | |
| `web-only` | Has no meaning outside a browser | `differences` (the reason) |
| `deferred` | Wanted, later | `differences` (the reason) |

An entry with a **`rule`** was classified by `lib/rules.mjs` and **nobody has looked at it**. An entry with a **`reconciled`** date is a
decision. Reports count the two apart. **A rule's classification is provisional until
somebody reviews it, and a converted file is not an accepted feature** (the owner, 2027-01-02). Rules only ever say `pending`, `backend-only` or `web-only`, and say `pending` when in doubt.

What Git knows is not typed: the source commit, the content id of the source, the date, and for a verification the native commit are
filled in by `set`. `show <file>` reads the last native commit, the importers and the shared destinations from Git and the code.

## Converting a file

```sh
node native/porting/ledger.mjs checklist /shows              # every control on a page; or name one file
node native/porting/ledger.mjs set components/ShowCard.tsx --status ported --native native/src/shows/ShowCard.tsx
# commit the native code first, then:
node native/porting/ledger.mjs set route:/shows --status verified --native native/src/app/shows.tsx \
  --evidence native/tests/shows.test.tsx,"manual: iPhone simulator, both themes"
node native/porting/ledger.mjs check
```

`portable` lists the modules of `lib/` that the native app could use as they are, and what binds each of the others.

One source may name several native files (`--native a,b`), and several sources the same one. `set` takes several files at once, and
writes nothing when the result would be wrong.

## Following the PWA to another commit

```sh
git fetch origin
node native/porting/ledger.mjs diff --to <commit>            # look first; writes nothing
node native/porting/ledger.mjs update --baseline <commit>    # every decision is kept
node native/porting/ledger.mjs check                         # what waits for a review
node native/porting/ledger.mjs reconcile <file or surface>   # looked at it, the native code is still right
```

- **Added** files and surfaces join as defaults. **Renamed** files keep their decisions. **Deleted** ones leave, unless somebody decided
  on them: then they stay, marked `gone`, until the native code is dealt with and the line is removed.
- **Modified** sources that were decided on ask for a review, and so do converted files that import something changed, and surfaces any
  of whose files changed. A review stays open over later updates until `reconcile` or `set` closes it. It is a look, not a conversion.

`check` exits 1 on errors (unaccounted files, missing native files or evidence, addresses no route answers, native links that open no
screen). Waiting reviews are listed and fail only with `--strict`.

## Known limits

- It reads source text with patterns, not a parser. It sees written-out addresses (`href="/shows"`, `` `/shows/${id}` ``), not ones built
  from a constant or sent by a notification or an e-mail. `routes` lists the pages no written-out link leads to, so that none is forgotten.
- Dialogs, menus and switchers are followed once per file and kind. Tabs are named one by one where their value is written out.
  `checklist` lists buttons and fields as a help for a person; single buttons have no entry of their own.
- Which features and permissions show a control is not read from the code. Record that in the evidence of the surface.
- Git calls a file renamed when at least half of it is the same. Less than that is a deletion and an addition, and a decision then waits as `gone`.
- The commit of a baseline or a decision must be in the clone. In a shallow clone, fetch it first.

Tests: `npm run test:ledger` in `native/`.
