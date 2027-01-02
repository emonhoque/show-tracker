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

- Both apps may be installed in one checkout. The PWA's `tsconfig.json` leaves `native/` out (an approved change outside this folder), so its type
  check never reads the native app or React Native's types.
- Generated output may lie in this folder. The PWA's `eslint.config.mjs` leaves out exactly what `native/.gitignore` names: `.expo/`, `ios/`, `android/`, `dist/`
  and `expo-env.d.ts`, each directly under `native/`. Everything else here is linted with the PWA's rules. Keep the two lists the same.
- **Write nothing by hand in `native/ios/` or `native/android/`:** Git ignores them, lint does not read them, and the next `expo prebuild` may replace them. A widget
  extension or a local module belongs in a folder of its own, such as `native/modules/<name>/`, whose own `ios/` and `android/` folders are linted as usual.
- `expo prebuild` also edits `app.json` and `package.json`. Look at that difference before committing it.
- `pwa-typecheck.d.ts` stood in for that exclusion. It is kept only so that the exclusion can be reviewed or dropped by itself. Delete it once the
  exclusion is adopted.
