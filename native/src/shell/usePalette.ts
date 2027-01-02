import { useColorScheme } from 'react-native'
import { defaultThemeId, resolvePalette } from '@/lib/theme-registry'

/** The default theme's colours, from the PWA's own module, in the device's light or dark setting. A member's choice comes with sign-in. */
export const usePalette = () => resolvePalette(defaultThemeId, useColorScheme() === 'dark' ? 'dark' : 'light')
