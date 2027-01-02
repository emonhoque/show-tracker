import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// eslint-config-next 16 ships native flat configs. Loading them through
// FlatCompat (the Next 15 pattern) crashes ESLint with a circular-structure
// error (DEC-013), so they are imported directly.
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    "node_modules/**",
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Impeccable installs the same generated agent tooling for both clients.
    ".agents/skills/impeccable/scripts/**",
    ".claude/skills/impeccable/scripts/**",
    ".local/**",
    // The private documentation repository (its own Git history, git-ignored here) may hold archived tooling.
    "docs/**",
    // What Expo generates for the native app: exactly the entries of native/.gitignore. Its own source (native/src and the rest) is linted.
    "native/.expo/**",
    "native/android/**",
    "native/dist/**",
    "native/ios/**",
    "native/expo-env.d.ts",
  ]),
]);

export default eslintConfig;
