# Handoff: Workstream 0, foundations (2027-01-02)

Branch `feat/native-foundations`, from `feat/v2.3.9-pass3` at `b868ac9164b2209de956e611c733159098fe296e`. That baseline is **provisional**. Development is
complete; the primary agent's independent review and the reconciliation with the approved Phase 3 Preview checkpoint are still to come. Nothing is merged, and no
CI, hosted service or deployment was used. Everything is inside `native/` except two approved exclusions, in the root
`tsconfig.json` and `eslint.config.mjs`, each in a commit of its own.

## Commits to review

Application repository, in order:

| Commit | What it holds |
| --- | --- |
| `d251affa2ac669ad27ab702e9b71637341256136` | The porting ledger, its commands and tests |
| `39aa438a8b37949afc9e3c9942977c09c0f9c411` | The ledger's `portable` command |
| `e5f8bb0c98f46ae562c58c9bc6f8e258fdee377a` | Handoff only: where the assessment is |
| `218d0ad6ac6234ef7dff02da0dca68e14d90e9c6` | The Expo app shell |
| `1df92b2db286e685f17cdeafdef8467250ed8a20` | Handoff wording only |
| **`1f8dadfe9f9866d34ffd78c0365de6536ead08da`** | **Integration review: `native` in `exclude` of the root `tsconfig.json`, and nothing else.** It can be dropped by itself |
| `747aaae2e3ca118d3baa14dae478acc0fcd187e5` | The ledger no longer takes that change for an upstream change |
| `cbce02f644caa0c2ac3311e4b618a45fea017a23` | The owner's decisions, in this handoff and the README |
| **`481811ac863d37b8deeec65d80b061c0f231fcbe`** | **Integration review: generated native output in the ignores of the root `eslint.config.mjs`, and nothing else.** It can be dropped by itself |
| The commit after it, the head of the branch | This handoff and the README, brought up to date |

Private documentation repository, branch `docs/native-foundations`, from `ea4ab8b0d14a194c678e98c96e770e150f3eaefc`, both in
`planning/native-foundations/COMPATIBILITY-ASSESSMENT.md`:

| Commit | What it holds |
| --- | --- |
| `49324fd66f17135e43030ae132e0ab341d5c92cf` | The compatibility assessment |
| `c15c78cb1ac0eac7e8993fcfbbc3864996a1bd76` | The owner's decisions in it |

## The owner's decisions (2027-01-02)

1. `native` in the root `tsconfig.json` exclusion is approved, as a separate commit for integration review: a narrow exception to the isolation of `native/`.
2. Cookie-based sign-in may be investigated for local prototypes only. The permanent authentication architecture is reviewed and approved separately before it is built.
3. Drawing artwork natively is deferred at first. All affected features stay accounted for in the ledger.
4. Administration and Import & Export are later native workstreams, not permanently excluded.
5. Automated ledger classifications are provisional until reviewed. A converted file is not an accepted feature.
6. The iPhone, simulator and Live Activity feasibility test is approved as the next planned workstream. **It is not to begin yet.**
7. Later the same day: a narrow change to `eslint.config.mjs` is approved, so that generated native build output is not linted. Native source keeps its lint, and the PWA's rules
   and coverage stay as they are.

For 3 and 4 the ledger was looked through. All 370 surfaces are `pending`, and so is every interface and logic file of artwork, Studio, Journal, Passport, Recap,
Administration and Import & Export; only their API routes and server modules are `backend-only`. The 47 `web-only` entries are the development catalogue, icons, splash
pictures, web manifests, the service worker, the install script, the link preview picture and crawler files.

## What is there

[porting/README.md](porting/README.md) explains the ledger, and [README.md](README.md) the app: Expo SDK 58, TypeScript, Expo Router, Jest and four tabs with placeholders.

No real screen is converted. The ledger has one decision, `lib/theme-registry.ts` as `shared`, because the shell takes its colours from it. Every
other status is a default that a rule gave and **nobody has reviewed**.

## Verified

- Ledger: 18 tests on small repositories (added, changed, renamed, deleted and returning files, moved pages, one-to-many, many-to-one, refused
  decisions, stale verifications, dead links). On this repository: a ledger made from `2412232a` (2026-12-19) with hand-set entries was updated to `b868ac91`
  (890 files added, 616 changed). Every decision was kept, each later change was reported, and the rest was the same as a ledger made fresh.
- Native app: types, two Jest tests (each tab opens its own screen; an unknown address leads Home), and JavaScript bundles for iOS, Android and the web.
- Both apps installed from their lock files in one fresh checkout of `1f8dadfe`: the PWA's type check passes; its whole lint gives no error and the same 7 warnings as
  Pass 3, none in `native/`; its compiled Tailwind styles are byte for byte those of Pass 3; 69 tests in the eight files that scan the repository or select its tests
  pass; the native types and tests pass.
- Generated output beside the PWA, at `481811ac` with both apps installed. **Real:** the iOS and Android projects of `expo prebuild`, `expo export` for iOS, Android and web in
  `native/dist/`, and the two release bundles of `expo export:embed` in the projects' build folders. **Stand-ins:** one file each for `.expo/`, `expo-env.d.ts`, CocoaPods and
  Gradle's own output, because nothing was compiled: this machine has no Xcode, CocoaPods or Android SDK.
  - Before the change lint failed on this output. After it lint passes, and the type check, the compiled styles and the 69 tests give the same results as without it.
  - The PWA's lint reads the same 2,290 files as at Pass 3, with the same result for each. The rules of ten files of different kinds are the same too.
  - A deliberate error was reported in `native/`, `native/src/`, `native/porting/`, and in folders called `ios`, `android` and `dist` deeper inside `native/`. The same error in
    the generated folders was not.
- Without the type check's exclusion and with `native/` not installed (as in CI), the PWA's type check passes too, through `pwa-typecheck.d.ts`.
- **Not verified:** nothing ran on a simulator or phone, no native build or signing, no request to the API, no full PWA suite and no production build.

## Known limits

- The ledger's own limits are in [porting/README.md](porting/README.md). Most important: buttons are listed by `checklist` and have no entries, and
  features and permissions are not read from the code.
- A pull request that touches `native/` runs the PWA's whole CI, and a push of it to `main` makes a deployment, because no rule in
  `scripts/lib/test-selection.mjs` and `scripts/vercel-ignore.mjs` names the folder. That is safe, only slow.

## Following the Phase 3 Preview baseline

```sh
git fetch origin && git merge <the Preview commit>        # once the owner approves it; a rebase would change the hashes above
node native/porting/ledger.mjs diff --to <the Preview commit>
node native/porting/ledger.mjs update --baseline <the Preview commit>
node native/porting/ledger.mjs check                      # exit 1 on a file without a rule or an address without a route
npm run test:ledger --prefix native
```

Commit the changed `ledger.json` by itself. An unknown file gets a rule in `porting/lib/rules.mjs`, not an entry by hand. Then `reconcile` or `set`
what `check` lists; today that can only be `lib/theme-registry.ts`.

## Outside `native/`, not approved and not done

- Optional: a rule for `native/` in `scripts/lib/test-selection.mjs` and `scripts/vercel-ignore.mjs`, so that native work neither runs the PWA's suites nor deploys it.

## Next

1. The primary agent's review of the commits above.
2. Reconciliation with the approved Phase 3 Preview checkpoint, as described above.
3. **Only when the owner assigns it:** the feasibility test. A development build on the owner's iPhone, signed with a free account together with a widget extension, and one
   local Live Activity with a countdown. It decides whether the main reason for the app works without a paid membership, and needs the owner's Mac or virtual machine and phone.
