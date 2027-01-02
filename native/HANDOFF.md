# Handoff: Workstream 0, foundations (2027-01-02)

Branch `feat/native-foundations`, from `feat/v2.3.9-pass3` at `b868ac91`. That baseline is **provisional**. Everything is inside `native/`. Nothing is
merged, and no CI, hosted service or deployment was used. The primary agent reviews this before it is adopted.

## Done

| Priority | Commits | Result |
| --- | --- | --- |
| 1. Porting ledger and its checks | `d251affa`, `39aa438a` | 1,737 entries for files, 370 surfaces, commands and tests: [porting/README.md](porting/README.md) |
| 2. Compatibility assessment | private documentation repository, branch `docs/native-foundations`, `49324fd6` | `planning/native-foundations/COMPATIBILITY-ASSESSMENT.md` |
| 3. Expo foundations | `218d0ad6` | Expo SDK 58, TypeScript, Expo Router, Jest; four tabs with placeholders: [README.md](README.md) |

No real screen is converted. The ledger has one decision, `lib/theme-registry.ts` as `shared`, because the shell takes its colours from it. Every
other status is a default that a rule gave and **nobody has reviewed**.

## Verified

- Ledger: 18 tests on small repositories (added, changed, renamed, deleted and returning files, moved pages, one-to-many, many-to-one, refused
  decisions, stale verifications, dead links). On this repository: a ledger made from `2412232a` (2026-12-19) with hand-set entries was updated to `b868ac91`
  (890 files added, 616 changed). Every decision was kept, each later change was reported, and the rest was the same as a ledger made fresh.
- Native app: types, two Jest tests (each tab opens its own screen; an unknown address leads Home), and JavaScript bundles for iOS, Android and the web.
- PWA on a clean checkout with `native/` in it: type check passes, and the compiled Tailwind styles are byte for byte the same. In the working checkout: lint of
  `native/` is clean, and the 66 tests in seven files that scan the repository or select its tests pass.
- **Not verified:** nothing ran on a simulator or phone, no native build or signing, no request to the API, no full PWA suite and no production build.

## Known limits

- The ledger's own limits are in [porting/README.md](porting/README.md). Most important: buttons are listed by `checklist` and have no entries, and
  features and permissions are not read from the code.
- Installing `native/` in the PWA's checkout breaks the PWA's local type check: [README.md](README.md), "Living beside the PWA".
- A pull request that touches `native/` runs the PWA's whole CI, and a push of it to `main` makes a deployment, because no rule in
  `scripts/lib/test-selection.mjs` and `scripts/vercel-ignore.mjs` names the folder. That is safe, only slow.

## Following the Phase 3 Preview baseline

```sh
git fetch origin && git merge <the Preview commit>        # or rebase, before anybody else uses this branch
node native/porting/ledger.mjs diff --to <the Preview commit>
node native/porting/ledger.mjs update --baseline <the Preview commit>
node native/porting/ledger.mjs check                      # exit 1 on a file without a rule or an address without a route
npm run test:ledger --prefix native
```

Commit the changed `ledger.json` by itself. An unknown file gets a rule in `porting/lib/rules.mjs`, not an entry by hand. Then `reconcile` or `set`
what `check` lists; today that can only be `lib/theme-registry.ts`.

## Changes outside `native/` that wait for the owner's approval

1. `"native"` in `exclude` of `tsconfig.json`; then `pwa-typecheck.d.ts` can go. Tried here without committing it: the check passes with `native/` installed.
2. Optional: a rule for `native/` in `scripts/lib/test-selection.mjs` and `scripts/vercel-ignore.mjs`, so that native work neither runs the PWA's suites nor deploys it.

## Next workstream, recommended

**A proof on the phone, before any screen:** a development build on the owner's iPhone, signed with a free account together with a widget extension, and one local Live
Activity with a countdown. It decides whether the main reason for the app works without a paid membership. It needs the owner's Mac or virtual machine and phone.

After that, or beside it on development data: the session and request client with the gate for held accounts and onboarding, then the themes and basic parts, then Shows and
Concert Day. The assessment gives the reasons and the decisions each one needs.
