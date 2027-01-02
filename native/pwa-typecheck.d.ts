// Read by the PWA's TypeScript only; native/tsconfig.json leaves it out.
//
// The PWA's tsconfig.json includes every .ts and .tsx file of the repository, and its build does not install native/. Without these lines
// `npm run typecheck` and the production build of the PWA would fail on the native app's imports. Here they become `any`; the native
// app is checked against the real types by its own `npm run typecheck`. Once the PWA's tsconfig.json excludes `native`, delete this file.
declare module 'react-native'
declare module 'react-native-safe-area-context'
declare module 'expo-*'
declare module '@testing-library/react-native'
declare module '@jest/globals'
