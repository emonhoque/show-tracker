module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/tests/**/*.test.tsx'],
  // Shared PWA modules lie outside this folder; their packages come from native/node_modules, as in metro.config.js.
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/../$1' },
  modulePaths: ['<rootDir>/node_modules'],
}
