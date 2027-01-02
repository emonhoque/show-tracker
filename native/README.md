# Show Tracker, native

The native app of Show Tracker: React Native and Expo, iOS first, with Android and the web kept possible. It lives in this folder only.
The web application (PWA) beside it is independent: nothing here is installed, built, tested or deployed with it, and nothing here changes it.

- [porting/README.md](porting/README.md): the ledger of what has been converted, and how to follow the PWA.
- [HANDOFF.md](HANDOFF.md): where the work stands, and what comes next.

## Run it

Expo SDK 58, its own `package.json` and lock file. All commands in `native/`:

```sh
npm ci
npm start                # then open it in a simulator, an emulator or a browser
npm run typecheck        # the native app against the real types
npm test                 # the app's tests (Jest)
npm run test:ledger      # the ledger's tests (Node alone, no install needed)
npm run ledger:check
npx expo export --platform ios --no-bytecode --output-dir /tmp/native-ios   # bundles without a Mac; also android, web
```

Live Activities and widgets do not run in Expo Go: they need a development build (`npx expo prebuild`, then Xcode). `ios/` and `android/` are
generated and ignored by Git. The app has no bundle identifier yet; choose one before the first build for a device.

## How it is put together

- `src/app/`: one file for each screen (Expo Router). Use the PWA's addresses, so that links and notifications keep their meaning.
- `src/shell/`: what every screen stands in. `tests/`: Jest.
- **Shared code:** `@/lib/…` and `@/content/…` mean the PWA's own modules, read where they are (`metro.config.js`, `jest.config.js`, `tsconfig.json`).
  Use only modules that `npm run ledger -- portable` lists as free, and record them as `shared`. Never edit them for the native app.
  Import native files with relative paths.
- `NEXT_PUBLIC_…` values are undefined here. Put no secret into an `EXPO_PUBLIC_…` value: it is readable in the app.

## Living beside the PWA

- `pwa-typecheck.d.ts` exists because the PWA's `tsconfig.json` includes every TypeScript file of the repository. With it, the PWA's type
  check and build pass on a clean checkout, where `native/` is not installed (as in CI and on Vercel).
- **With `native/node_modules` installed in the same checkout, the PWA's `npm run typecheck` fails** in two PWA files: TypeScript then also loads
  React Native's own `fetch` and `FormData` types. Use a separate clone or worktree for native work, or remove `native/node_modules` first. The clean cure is
  one word in the PWA's `tsconfig.json`, `"native"` in `exclude`; that file lies outside this folder and waits for the owner's approval.
