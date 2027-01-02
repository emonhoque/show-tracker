// Two things differ from Expo's defaults, both for modules shared with the PWA (porting status "shared"):
// - `@/lib/…` means the repository's own folders, as in the PWA, so a shared module's imports work unchanged;
// - a package imported by a shared module is taken from native/node_modules, never from the PWA's, so there is one copy of each.
/* eslint-disable @typescript-eslint/no-require-imports -- Metro reads this file as CommonJS. */
const { join, resolve, sep } = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const repository = resolve(__dirname, '..')
const config = getDefaultConfig(__dirname)
// Only folders that hold shareable modules: Metro never looks at the rest of the PWA.
config.watchFolders = [join(repository, 'lib'), join(repository, 'content')]

const own = __dirname + sep
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('@/')) return context.resolveRequest(context, join(repository, name.slice(2)), platform)
  const shared = !context.originModulePath.startsWith(own) && !name.startsWith('.') && !name.startsWith('/')
  return context.resolveRequest(shared ? { ...context, originModulePath: join(__dirname, 'package.json') } : context, name, platform)
}

module.exports = config
